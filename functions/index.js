const functions = require('firebase-functions');
const admin = require('firebase-admin');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const Busboy = require('busboy');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');

console.log('Initializing ET SPARK API...');

// Initialize Firebase Admin SDK
admin.initializeApp();
const db = admin.firestore();
const auth = admin.auth();
// Cloud Functions (1st gen) already buffers the full request body into req.rawBody before
// Express sees it, so multer's usual approach of streaming directly off `req` finds an
// already-drained stream and fails with "Unexpected end of form". Parsing req.rawBody
// directly with busboy sidesteps that entirely.
function parseSingleFileUpload(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const busboy = Busboy({ headers: req.headers, limits: { fileSize: maxBytes } });
    let fileBuffer = null;
    let fileMimetype = null;
    let sawFile = false;
    let tooLarge = false;

    busboy.on('file', (fieldname, fileStream, info) => {
      sawFile = true;
      fileMimetype = info.mimeType;
      const chunks = [];
      fileStream.on('data', (chunk) => chunks.push(chunk));
      fileStream.on('limit', () => { tooLarge = true; });
      fileStream.on('end', () => { fileBuffer = Buffer.concat(chunks); });
    });

    busboy.on('error', (err) => reject(err));
    busboy.on('finish', () => {
      if (tooLarge) return reject(new Error('File exceeds the maximum allowed size'));
      if (!sawFile || !fileBuffer) return reject(new Error('No file uploaded'));
      resolve({ buffer: fileBuffer, mimetype: fileMimetype });
    });

    busboy.end(req.rawBody);
  });
}

const FILE_BASE_URL = 'https://europe-west1-abay-clone-project-36721.cloudfunctions.net/api';

async function uploadImageBuffer(buffer, contentType, destinationPath) {
  // Neither getSignedUrl() (needs iam.serviceAccounts.signBlob, which this project's
  // runtime service account doesn't have) nor makePublic() (fails outright on buckets
  // with Uniform Bucket-Level Access, the default for newly-created buckets, which this
  // one is) are usable here. Simplest robust option: don't try to make the object public
  // at all — just save it, and serve it back through our own /files/* route below using
  // the Admin SDK, which always has full read access to the project's own bucket
  // regardless of ACLs, signing permissions, or bucket-level access settings.
  const bucket = admin.storage().bucket();
  const file = bucket.file(destinationPath);
  await file.save(buffer, { metadata: { contentType } });
  return `${FILE_BASE_URL}/files/${destinationPath}`;
}

console.log('Admin SDK initialized');

// Create Express app
const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

console.log('Express app created');

// Middleware to strip /api prefix (Firebase Hosting rewrites /api/** to this function)
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} (original: ${req.url})`);
  if (req.path.startsWith('/api')) {
    const newUrl = req.url.replace(/^\/api/, '') || '/';
    console.log(`Stripping /api prefix: ${req.url} -> ${newUrl}`);
    req.url = newUrl;
  }
  next();
});

// Firestore Timestamp fields (createdAt, updatedAt, deliveredAt, ...) come back from doc.data()
// as Timestamp instances, not strings. JSON.stringify-ing them directly produces
// {_seconds, _nanoseconds} objects that `new Date(...)` on the client can't parse ("Invalid Date").
// Converting every response through this before it goes out means no individual route handler
// has to remember to call .toDate() on every timestamp field it happens to pass through.
function sanitizeTimestamps(value) {
  // Detect Firestore timestamps by their methods, not by class: admin.firestore.Timestamp
  // is not always exposed the same way across firebase-admin versions.
  if (value && typeof value === 'object' && typeof value.toDate === 'function' && typeof value.toMillis === 'function') {
    return value.toDate().toISOString();
  }
  if (Array.isArray(value)) return value.map(sanitizeTimestamps);
  if (value && typeof value === 'object' && value.constructor === Object) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = sanitizeTimestamps(value[key]);
    return out;
  }
  return value;
}
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body) => originalJson(sanitizeTimestamps(body));
  next();
});

// ─── Authentication Middleware ───────────────────────────────────────────────
// Accepts either a JWT (web admin login) or a Firebase ID token (mobile phone auth).
const verifyToken = async (req, res, next) => {
  const token = req.headers.authorization?.split('Bearer ')[1];
  if (!token) return res.status(401).json({ success: false, message: 'No token' });

  try {
    const decodedJWT = jwt.verify(token, 'et-spark-secret-key');
    if (!decodedJWT.uid) return res.status(401).json({ success: false, message: 'Invalid token' });
    req.userId = decodedJWT.uid;
    return next();
  } catch (jwtErr) {
    try {
      const decodedFirebase = await admin.auth().verifyIdToken(token);
      req.userId = decodedFirebase.uid;
      return next();
    } catch (firebaseErr) {
      console.error('Token verification failed:', firebaseErr.message);
      return res.status(401).json({ success: false, message: 'Invalid token' });
    }
  }
};

// Canonical form for Ethiopian numbers (251XXXXXXXXX), so an order's recipient
// phone can be matched against a customer's login phone regardless of how the
// store typed it ("0911…", "911…", "+251 911…").
const normalizeEthiopiaPhone = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('251')) return digits;
  if (digits.startsWith('0')) return `251${digits.slice(1)}`;
  if (digits.length === 9) return `251${digits}`;
  return digits;
};

// Every /admin route requires a signed-in user whose profile has the ADMIN role.
// Previously these routes only checked that someone was logged in.
const requireAdminRole = async (req, res, next) => {
  try {
    const userDoc = await db.collection('users').doc(req.userId).get();
    if (!userDoc.exists || userDoc.data().role !== 'ADMIN') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }
    return next();
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
app.use('/admin', verifyToken, requireAdminRole);

// ─── Auth Routes ────────────────────────────────────────────────────────────

// Retired: this endpoint accepted any role from the request body, so anyone could
// create an ADMIN account. Sign-up now goes through /auth/otp/* and /auth/register/complete.
app.post('/register', (req, res) => {
  res.status(410).json({ success: false, message: 'Use /auth/otp/request and /auth/register/complete to sign up' });
});

// Retired: admin and store sign-in now goes through Firebase Auth on the client
// (see web/src/store/authSlice.js). Kept as a 410 so old clients get a clear answer.
app.post('/login', (req, res) => {
  res.status(410).json({ success: false, message: 'Password login has moved to Firebase sign-in. Update the app.' });
});

app.get('/auth/me', async (req, res) => {
  try {
    const token = req.headers.authorization?.split('Bearer ')[1];
    if (!token) return res.status(401).json({ success: false, message: 'No token' });

    let uid, isFirebaseToken = false;

    try {
      // Try to verify as JWT token first (web admin login)
      const decodedJWT = jwt.verify(token, 'et-spark-secret-key');
      uid = decodedJWT.uid;
    } catch (jwtErr) {
      // If JWT fails, try Firebase ID token (mobile phone auth)
      try {
        const decodedFirebase = await admin.auth().verifyIdToken(token);
        uid = decodedFirebase.uid;
        isFirebaseToken = true;
      } catch (firebaseErr) {
        console.error('Token verification failed:', firebaseErr.message);
        return res.status(401).json({ success: false, message: 'Invalid token' });
      }
    }

    if (!uid) {
      // Valid JWT (e.g. a REGISTER verificationToken) but not a session token — has no uid.
      return res.status(401).json({ success: false, message: 'Invalid token' });
    }

    // Retrieve user from Firestore
    const userDoc = await db.collection('users').doc(uid).get();

    if (!userDoc.exists) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const userData = {
      uid,
      ...userDoc.data()
    };

    // If user is a driver, fetch driver profile
    if (userData.role === 'DRIVER') {
      const driverDoc = await db.collection('drivers').doc(uid).get();
      if (driverDoc.exists) {
        userData.driver = {
          uid,
          ...driverDoc.data()
        };
      }
    }

    res.json({ success: true, data: userData });
  } catch (err) {
    console.error('Auth/me error:', err.message);
    res.status(500).json({ success: false, message: err.message || 'Failed to get user' });
  }
});

app.patch('/auth/profile', verifyToken, async (req, res) => {
  try {
    const { fullName, email } = req.body;
    if (!fullName || !fullName.trim()) {
      return res.status(400).json({ success: false, message: 'fullName is required' });
    }

    await db.collection('users').doc(req.userId).set({
      fullName: fullName.trim(),
      email: email || null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, message: 'Profile updated' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Mock OTP Routes ──────────────────────────────────────────────────────────
// No SMS gateway is configured — every request/verify uses a fixed test code.
// Good enough for development and QA; swap for a real SMS provider before
// handling real driver/store sign-ups.
const MOCK_OTP_CODE = '123456';
const OTP_TTL_MS = 5 * 60 * 1000;

app.post('/auth/otp/request', async (req, res) => {
  try {
    const { phone, purpose } = req.body;
    if (!phone) return res.status(400).json({ success: false, message: 'Phone is required' });
    const normalizedPurpose = purpose === 'REGISTER' ? 'REGISTER' : 'LOGIN';

    if (normalizedPurpose === 'LOGIN') {
      const userSnap = await db.collection('users').where('phone', '==', phone).limit(1).get();
      if (userSnap.empty) {
        return res.status(404).json({ success: false, message: 'No account found for this phone number' });
      }
    }

    await db.collection('otpCodes').doc(phone).set({
      code: MOCK_OTP_CODE,
      purpose: normalizedPurpose,
      expiresAt: Date.now() + OTP_TTL_MS,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, data: { devCode: MOCK_OTP_CODE } });
  } catch (err) {
    console.error('OTP request error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/auth/otp/verify-register', async (req, res) => {
  try {
    const { phone, code } = req.body;
    if (!phone || !code) return res.status(400).json({ success: false, message: 'Phone and code are required' });

    const otpDoc = await db.collection('otpCodes').doc(phone).get();
    if (!otpDoc.exists) return res.status(400).json({ success: false, message: 'No code was requested for this phone' });
    const otpData = otpDoc.data();
    if (otpData.code !== code) return res.status(400).json({ success: false, message: 'Invalid code' });
    if (Date.now() > otpData.expiresAt) return res.status(400).json({ success: false, message: 'Code expired. Request a new one.' });

    await db.collection('otpCodes').doc(phone).delete();

    const verificationToken = jwt.sign({ phone, purpose: 'REGISTER' }, 'et-spark-secret-key', { expiresIn: '15m' });
    res.json({ success: true, data: { verificationToken } });
  } catch (err) {
    console.error('OTP verify-register error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/auth/otp/verify-login', async (req, res) => {
  try {
    const { phone, code } = req.body;
    if (!phone || !code) return res.status(400).json({ success: false, message: 'Phone and code are required' });

    const otpDoc = await db.collection('otpCodes').doc(phone).get();
    if (!otpDoc.exists) return res.status(400).json({ success: false, message: 'No code was requested for this phone' });
    const otpData = otpDoc.data();
    if (otpData.code !== code) return res.status(400).json({ success: false, message: 'Invalid code' });
    if (Date.now() > otpData.expiresAt) return res.status(400).json({ success: false, message: 'Code expired. Request a new one.' });

    const userSnap = await db.collection('users').where('phone', '==', phone).limit(1).get();
    if (userSnap.empty) return res.status(404).json({ success: false, message: 'No account found for this phone number' });

    await db.collection('otpCodes').doc(phone).delete();

    const accessToken = jwt.sign({ uid: userSnap.docs[0].id, phone }, 'et-spark-secret-key', { expiresIn: '7d' });
    res.json({ success: true, data: { accessToken } });
  } catch (err) {
    console.error('OTP verify-login error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/auth/firebase/provision-simple', async (req, res) => {
  try {
    const { fullName, role, phone, email } = req.body;
    if (!fullName || !role || !phone) {
      return res.status(400).json({ success: false, message: 'fullName, role, and phone are required' });
    }

    const existing = await db.collection('users').where('phone', '==', phone).limit(1).get();
    if (!existing.empty) {
      return res.status(409).json({ success: false, message: 'An account with this phone number already exists' });
    }

    let userRecord;
    try {
      userRecord = await auth.createUser({
        phoneNumber: phone,
        email: email || undefined,
        displayName: fullName,
      });
    } catch (createErr) {
      if (createErr.code === 'auth/phone-number-already-exists') {
        // Orphaned Firebase Auth account from earlier testing with no Firestore profile yet — reuse it.
        userRecord = await auth.getUserByPhoneNumber(phone);
      } else {
        throw createErr;
      }
    }

    await db.collection('users').doc(userRecord.uid).set({
      phone,
      fullName,
      email: email || null,
      role,
      isVerified: true,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const accessToken = jwt.sign({ uid: userRecord.uid, phone }, 'et-spark-secret-key', { expiresIn: '7d' });
    res.json({ success: true, data: { accessToken, uid: userRecord.uid } });
  } catch (err) {
    console.error('Provision-simple error:', err.message);
    res.status(400).json({ success: false, message: err.message || 'Registration failed' });
  }
});

// Finishes the web store-signup flow: exchanges the phone-verified JWT from
// POST /auth/otp/verify-register for a real account, same underlying logic as
// /auth/firebase/provision-simple but driven by the verification token (so the
// phone number can't be spoofed by the client) rather than a raw phone field.
app.post('/auth/register/complete', async (req, res) => {
  try {
    const { verificationToken, fullName, email, role, password } = req.body;
    if (!verificationToken || !fullName || !role) {
      return res.status(400).json({ success: false, message: 'verificationToken, fullName, and role are required' });
    }
    if (role === 'STORE' && !email) {
      return res.status(400).json({ success: false, message: 'Email is required for store accounts' });
    }
    if (role === 'STORE' && (typeof password !== 'string' || password.length < 8)) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }

    let decoded;
    try {
      decoded = jwt.verify(verificationToken, 'et-spark-secret-key');
    } catch {
      return res.status(401).json({ success: false, message: 'Verification expired — please verify your phone again' });
    }
    if (decoded.purpose !== 'REGISTER' || !decoded.phone) {
      return res.status(401).json({ success: false, message: 'Invalid verification token' });
    }
    // Self-service sign-up is only for stores and customers. Drivers and admins
    // are provisioned through their own flows, never from this public endpoint.
    if (!['STORE', 'CUSTOMER'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Role must be STORE or CUSTOMER' });
    }

    const phone = decoded.phone;

    const existing = await db.collection('users').where('phone', '==', phone).limit(1).get();
    if (!existing.empty) {
      return res.status(409).json({ success: false, message: 'An account with this phone number already exists' });
    }

    // Stores get a Firebase Auth email and password so they can sign in on the web.
    // Customers have no password; they sign in with the phone code.
    const credentials = {
      displayName: fullName,
      ...(email ? { email } : {}),
      ...(role === 'STORE' ? { password } : {}),
    };

    let userRecord;
    try {
      userRecord = await auth.createUser({ phoneNumber: phone, ...credentials });
    } catch (createErr) {
      if (createErr.code === 'auth/email-already-exists') {
        return res.status(409).json({ success: false, message: 'An account with this email already exists' });
      }
      if (createErr.code === 'auth/phone-number-already-exists') {
        // Orphaned Firebase Auth account from earlier testing: reuse it and set the new credentials.
        userRecord = await auth.getUserByPhoneNumber(phone);
        await auth.updateUser(userRecord.uid, credentials);
      } else {
        throw createErr;
      }
    }

    await db.collection('users').doc(userRecord.uid).set({
      phone,
      fullName,
      email: email || null,
      role,
      isVerified: true,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const accessToken = jwt.sign({ uid: userRecord.uid, phone }, 'et-spark-secret-key', { expiresIn: '7d' });
    res.json({
      success: true,
      data: { accessToken, user: { uid: userRecord.uid, fullName, phone, email: email || null, role } },
    });
  } catch (err) {
    console.error('Register/complete error:', err.message);
    res.status(400).json({ success: false, message: err.message || 'Registration failed' });
  }
});

// ─── Driver Routes ──────────────────────────────────────────────────────────

app.get('/drivers', async (req, res) => {
  try {
    const snapshot = await db.collection('users')
      .where('role', '==', 'DRIVER')
      .limit(50)
      .get();

    const drivers = [];
    snapshot.forEach(doc => {
      drivers.push({ id: doc.id, ...doc.data() });
    });

    res.json({ success: true, data: drivers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/drivers', verifyToken, async (req, res) => {
  try {
    const { licenseNumber, vehicleType, plateNumber } = req.body;

    await db.collection('drivers').doc(req.userId).set({
      userId: req.userId,
      licenseNumber,
      vehicleType,
      plateNumber,
      status: 'PENDING',
      earnings: 0,
      rating: 0,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, message: 'Driver profile created' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/driver/toggle-online', async (req, res) => {
  try {
    const token = req.headers.authorization?.split('Bearer ')[1];
    if (!token) return res.status(401).json({ success: false, message: 'Authentication required' });

    let userId;
    try {
      const decodedJWT = jwt.verify(token, 'et-spark-secret-key');
      userId = decodedJWT.uid;
    } catch (jwtErr) {
      try {
        const decodedFirebase = await admin.auth().verifyIdToken(token);
        userId = decodedFirebase.uid;
      } catch (firebaseErr) {
        return res.status(401).json({ success: false, message: 'Invalid token' });
      }
    }

    // Get current driver status
    const driverDoc = await db.collection('drivers').doc(userId).get();
    if (!driverDoc.exists) {
      return res.status(404).json({ success: false, message: 'Driver profile not found' });
    }

    const currentStatus = driverDoc.data().status || 'OFFLINE';
    const newStatus = currentStatus === 'ONLINE' ? 'OFFLINE' : 'ONLINE';

    // Update driver status
    await db.collection('drivers').doc(userId).update({
      status: newStatus,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({
      success: true,
      data: {
        status: newStatus,
        message: `Driver is now ${newStatus.toLowerCase()}`
      }
    });
  } catch (err) {
    console.error('Toggle online error:', err.message);
    res.status(400).json({ success: false, message: err.message || 'Failed to toggle status' });
  }
});

app.post('/driver/register', async (req, res) => {
  try {
    console.log('[DRIVER/REGISTER] Request received');
    console.log('[DRIVER/REGISTER] Headers:', req.headers.authorization ? 'Bearer token present' : 'NO TOKEN');
    console.log('[DRIVER/REGISTER] Body keys:', Object.keys(req.body));

    const token = req.headers.authorization?.split('Bearer ')[1];
    if (!token) {
      console.error('[DRIVER/REGISTER] No token provided');
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    let userId;
    try {
      const decodedJWT = jwt.verify(token, 'et-spark-secret-key');
      userId = decodedJWT.uid;
      console.log('[DRIVER/REGISTER] JWT token verified, userId:', userId);
    } catch (jwtErr) {
      console.log('[DRIVER/REGISTER] JWT failed, trying Firebase token...');
      try {
        const decodedFirebase = await admin.auth().verifyIdToken(token);
        userId = decodedFirebase.uid;
        console.log('[DRIVER/REGISTER] Firebase token verified, userId:', userId);
      } catch (firebaseErr) {
        console.error('[DRIVER/REGISTER] Firebase token failed:', firebaseErr.message);
        return res.status(401).json({ success: false, message: 'Invalid token' });
      }
    }

    const {
      fullName, dateOfBirth, gender, nationalId, emergencyContactName, emergencyContactPhone,
      city, homeAddress, vehicleType, vehicleMake, vehicleModel, vehicleYear, vehicleColor, vehiclePlate,
      licenseNumber, licenseClass, licenseExpiry
    } = req.body;

    console.log('[DRIVER/REGISTER] Validating fields...');
    const missing = [];
    if (!fullName) missing.push('fullName');
    if (!emergencyContactPhone) missing.push('emergencyContactPhone');
    if (!city) missing.push('city');
    if (!vehicleType) missing.push('vehicleType');
    if (!vehiclePlate) missing.push('vehiclePlate');
    if (!licenseNumber) missing.push('licenseNumber');
    if (!licenseExpiry) missing.push('licenseExpiry');

    if (missing.length > 0) {
      console.error('[DRIVER/REGISTER] Missing fields:', missing);
      return res.status(400).json({ success: false, message: `Missing required fields: ${missing.join(', ')}` });
    }

    console.log('[DRIVER/REGISTER] Saving to Firestore...');
    const docRef = await db.collection('driverApplications').add({
      userId,
      fullName: fullName.trim(),
      dateOfBirth: dateOfBirth || null,
      gender: gender || null,
      nationalId: nationalId || null,
      emergencyContactName: emergencyContactName || null,
      emergencyContactPhone: emergencyContactPhone.trim(),
      city,
      homeAddress: homeAddress || null,
      vehicleType,
      vehicleMake: vehicleMake || null,
      vehicleModel: vehicleModel || null,
      vehicleYear: vehicleYear || null,
      vehicleColor: vehicleColor || null,
      vehiclePlate: vehiclePlate.toUpperCase(),
      licenseNumber: licenseNumber.trim(),
      licenseClass: licenseClass || null,
      licenseExpiry,
      status: 'PENDING',
      rejectionReason: null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Also create the driver profile now, but PENDING — the app already knows how to show
    // a "your application is under review" state for this status and blocks going online
    // until an admin approves it via PATCH /admin/driver-applications/:id/approve.
    await db.collection('drivers').doc(userId).set({
      userId,
      fullName: fullName.trim(),
      dateOfBirth: dateOfBirth || null,
      gender: gender || null,
      nationalId: nationalId || null,
      emergencyContactName: emergencyContactName || null,
      emergencyContactPhone: emergencyContactPhone.trim(),
      city,
      homeAddress: homeAddress || null,
      vehicleType,
      vehicleMake: vehicleMake || null,
      vehicleModel: vehicleModel || null,
      vehicleYear: vehicleYear || null,
      vehicleColor: vehicleColor || null,
      vehiclePlate: vehiclePlate.toUpperCase(),
      licenseNumber: licenseNumber.trim(),
      licenseClass: licenseClass || null,
      licenseExpiry,
      status: 'PENDING',
      totalEarnings: 0,
      rating: 0,
      totalDeliveries: 0,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    console.log('[DRIVER/REGISTER] Success! Application ID:', docRef.id);
    res.json({
      success: true,
      message: 'Driver application submitted successfully',
      data: { applicationId: docRef.id }
    });
  } catch (err) {
    console.error('[DRIVER/REGISTER] Error:', err.message);
    console.error('[DRIVER/REGISTER] Stack:', err.stack);
    res.status(400).json({ success: false, message: err.message || 'Registration failed' });
  }
});

// Lets an approved/pending driver update the personal, vehicle, and license
// details captured at registration — /auth/profile only covers fullName/email
// on the users collection, this covers everything else on the drivers doc.
app.patch('/driver/profile', verifyToken, async (req, res) => {
  try {
    const {
      dateOfBirth, nationalId, emergencyContactName, emergencyContactPhone, homeAddress,
      vehicleMake, vehicleModel, vehicleYear, vehicleColor, vehiclePlate,
      licenseNumber, licenseClass, licenseExpiry,
    } = req.body;

    const update = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    if (dateOfBirth !== undefined) update.dateOfBirth = dateOfBirth || null;
    if (nationalId !== undefined) update.nationalId = nationalId || null;
    if (emergencyContactName !== undefined) update.emergencyContactName = emergencyContactName || null;
    if (emergencyContactPhone !== undefined) update.emergencyContactPhone = emergencyContactPhone || null;
    if (homeAddress !== undefined) update.homeAddress = homeAddress || null;
    if (vehicleMake !== undefined) update.vehicleMake = vehicleMake || null;
    if (vehicleModel !== undefined) update.vehicleModel = vehicleModel || null;
    if (vehicleYear !== undefined) update.vehicleYear = vehicleYear || null;
    if (vehicleColor !== undefined) update.vehicleColor = vehicleColor || null;
    if (vehiclePlate !== undefined) update.vehiclePlate = vehiclePlate ? vehiclePlate.toUpperCase() : null;
    if (licenseNumber !== undefined) update.licenseNumber = licenseNumber || null;
    if (licenseClass !== undefined) update.licenseClass = licenseClass || null;
    if (licenseExpiry !== undefined) update.licenseExpiry = licenseExpiry || null;

    await db.collection('drivers').doc(req.userId).set(update, { merge: true });
    res.json({ success: true, message: 'Driver profile updated' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

app.get('/driver/earnings', verifyToken, async (req, res) => {
  try {
    const period = req.query.period || 'today';
    const now = new Date();
    let start;
    if (period === 'week') {
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1);
      start = new Date(now.getFullYear(), now.getMonth(), diff);
    } else if (period === 'month') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }

    const snapshot = await db.collection('orders')
      .where('driverId', '==', req.userId)
      .get();

    const delivered = snapshot.docs
      .map((doc) => doc.data())
      .filter((o) => o.status === 'DELIVERED' && (o.deliveredAt?.toDate?.() ?? o.createdAt?.toDate?.()) >= start);

    const totalEarnings = delivered.reduce((sum, o) => sum + (o.driverFee || 0), 0);
    const totalDeliveries = delivered.length;
    const avgPerTrip = totalDeliveries > 0 ? totalEarnings / totalDeliveries : 0;

    res.json({
      success: true,
      data: { totalEarnings, totalDeliveries, avgPerTrip, period },
    });
  } catch (err) {
    console.error('Driver earnings error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/driver/orders/nearby', verifyToken, async (req, res) => {
  try {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const radiusKm = parseFloat(req.query.radius) || 10;

    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return res.status(400).json({ success: false, message: 'lat and lng are required' });
    }

    const commissionDoc = await db.collection('commissionSettings').doc('default').get();
    const driverCommissionPercent = commissionDoc.exists
      ? (commissionDoc.data().driverCommissionPercent ?? 85)
      : 85;

    const snapshot = await db.collection('orders')
      .where('status', '==', 'SEARCHING_DRIVER')
      .get();

    const storeNameCache = {};
    const nearby = [];

    for (const doc of snapshot.docs) {
      const order = doc.data();
      if (typeof order.pickupLat !== 'number' || typeof order.pickupLng !== 'number') continue;
      if (order.rejectedByDriverIds?.includes(req.userId)) continue;

      const distanceKm = haversineKm(lat, lng, order.pickupLat, order.pickupLng);
      if (distanceKm > radiusKm) continue;

      if (!(order.storeId in storeNameCache)) {
        const storeSnap = await db.collection('stores').where('userId', '==', order.storeId).limit(1).get();
        storeNameCache[order.storeId] = storeSnap.empty ? 'Store' : storeSnap.docs[0].data().storeName;
      }

      const driverFee = order.driverFee ?? Math.round((order.totalAmount || 0) * (driverCommissionPercent / 100));

      nearby.push({
        id: doc.id,
        ...order,
        driverFee,
        distanceKm,
        store: { storeName: storeNameCache[order.storeId] },
      });
    }

    nearby.sort((a, b) => a.distanceKm - b.distanceKm);

    res.json({ success: true, data: nearby });
  } catch (err) {
    console.error('Nearby orders error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

const SURGE_CITIES = ['Addis Ababa', 'Dire Dawa', 'Hawassa', 'Bahir Dar', 'Mekelle', 'Adama', 'Jimma', 'Dessie', 'Gondar'];
const SURGE_PEAK_WINDOWS = [
  { start: 7, end: 9, multiplier: 1.3, reason: 'Morning rush' },
  { start: 12, end: 14, multiplier: 1.2, reason: 'Lunch rush' },
  { start: 17, end: 20, multiplier: 1.4, reason: 'Evening rush' },
];

// A manual admin override (set via PATCH /admin/surge) always wins; otherwise falls
// back to a fixed Addis-time peak-hour schedule. Shared by /driver/surge,
// /admin/surge, and the order fare estimate so all three agree on the same number.
async function computeSurgeForCity(city) {
  const overrideDoc = await db.collection('surgeOverrides').doc(city).get();
  const manualOverride = overrideDoc.exists ? (overrideDoc.data().multiplier || 1.0) : 1.0;
  if (manualOverride > 1.0) {
    return { city, isSurge: true, multiplier: manualOverride, reason: 'Manual override', manualOverride };
  }

  const hour = (new Date().getUTCHours() + ETHIOPIA_UTC_OFFSET_HOURS) % 24;
  const active = SURGE_PEAK_WINDOWS.find((w) => hour >= w.start && hour < w.end);
  if (active) {
    return { city, isSurge: true, multiplier: active.multiplier, reason: active.reason, manualOverride: 1.0 };
  }
  return { city, isSurge: false, multiplier: 1.0, reason: null, manualOverride: 1.0 };
}

app.get('/driver/surge', verifyToken, async (req, res) => {
  try {
    const surge = await computeSurgeForCity(req.query.city || 'Addis Ababa');
    res.json({ success: true, data: surge });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

const ETHIOPIA_UTC_OFFSET_HOURS = 3; // EAT is UTC+3 year-round — no DST to account for

app.get('/driver/activity-heatmap', verifyToken, async (req, res) => {
  try {
    // Aggregates ALL historical orders by hour-of-day (not just "today"), same approach
    // real "popular times"-style charts use — a single day's data isn't a pattern, a
    // typical-hour distribution built from everything seen so far is.
    const snapshot = await db.collection('orders').get();

    const hourCounts = new Array(24).fill(0);
    let totalOrders = 0;

    snapshot.forEach((doc) => {
      const date = doc.data().createdAt?.toDate?.();
      if (!date) return;
      // Cloud Functions run in UTC — bucket by Ethiopia local hour, not the server's,
      // otherwise every order lands ~3 hours off from when it actually happened locally.
      const addisHour = (date.getUTCHours() + ETHIOPIA_UTC_OFFSET_HOURS) % 24;
      hourCounts[addisHour] += 1;
      totalOrders += 1;
    });

    const maxCount = Math.max(...hourCounts);
    const normalized = hourCounts.map((count) => (maxCount > 0 ? count / maxCount : 0));

    res.json({
      success: true,
      data: { hourCounts, normalized, totalOrders },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/driver/push-token', verifyToken, async (req, res) => {
  try {
    const { token, platform } = req.body;
    if (!token) return res.status(400).json({ success: false, message: 'token is required' });

    await db.collection('drivers').doc(req.userId).set({
      pushToken: token,
      pushPlatform: platform || null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, message: 'Push token registered' });
  } catch (err) {
    console.error('Push token error:', err.message);
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/driver/location', verifyToken, async (req, res) => {
  try {
    const { lat, lng } = req.body;
    if (typeof lat !== 'number' || typeof lng !== 'number') {
      return res.status(400).json({ success: false, message: 'lat and lng must be numbers' });
    }

    await db.collection('drivers').doc(req.userId).set({
      location: { lat, lng },
      locationUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, message: 'Location updated' });
  } catch (err) {
    console.error('Driver location error:', err.message);
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Store Routes ───────────────────────────────────────────────────────────

app.get('/stores', async (req, res) => {
  try {
    const snapshot = await db.collection('stores')
      .limit(100)
      .get();

    const stores = [];
    snapshot.forEach(doc => {
      stores.push({ id: doc.id, ...doc.data() });
    });

    res.json({ success: true, data: stores });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/stores', verifyToken, async (req, res) => {
  try {
    const { storeName, address, city } = req.body;

    const docRef = await db.collection('stores').add({
      userId: req.userId,
      storeName,
      address,
      city,
      status: 'PENDING',
      verified: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, data: { id: docRef.id } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// The store-signup flow's final step (RegisterPage.jsx) — separate from the
// generic POST /stores above, which only captures a minimal subset of fields.
app.post('/store/register', verifyToken, async (req, res) => {
  try {
    const { storeName, storeType, address, city, subcity, phone, description, lat, lng } = req.body;
    if (!storeName || !city || !address) {
      return res.status(400).json({ success: false, message: 'storeName, city, and address are required' });
    }
    const category = normalizeCategory(req.body.category);
    if (req.body.category !== undefined && !category) {
      return res.status(400).json({ success: false, message: 'category must be GROCERY or FOOD' });
    }

    const existing = await db.collection('stores').where('userId', '==', req.userId).limit(1).get();
    const payload = {
      userId: req.userId,
      storeName,
      storeType: storeType || 'OTHER',
      ...(category ? { category } : {}),
      address,
      city,
      subcity: subcity || null,
      phone: phone || null,
      description: description || null,
      lat: lat != null ? Number(lat) : null,
      lng: lng != null ? Number(lng) : null,
      isVerified: false,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    let storeId;
    if (existing.empty) {
      const docRef = await db.collection('stores').add({
        ...payload,
        status: 'PENDING',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      storeId = docRef.id;
    } else {
      storeId = existing.docs[0].id;
      await db.collection('stores').doc(storeId).set(payload, { merge: true });
    }

    res.json({ success: true, data: { id: storeId } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

async function getStoreDocByUserId(userId) {
  const snap = await db.collection('stores').where('userId', '==', userId).limit(1).get();
  return snap.empty ? null : snap.docs[0];
}

app.get('/store/profile', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) {
      return res.status(404).json({ success: false, message: 'Store profile not found' });
    }

    const ordersSnap = await db.collection('orders').where('storeId', '==', req.userId).get();

    res.json({
      success: true,
      data: { id: storeDoc.id, ...storeDoc.data(), _count: { orders: ordersSnap.size } },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/store/profile', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) {
      return res.status(404).json({ success: false, message: 'Store profile not found' });
    }

    const { storeName, storeType, phone, address, city, subcity, woreda, description } = req.body;
    const update = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    if (req.body.category !== undefined) {
      const category = normalizeCategory(req.body.category);
      if (!category) return res.status(400).json({ success: false, message: 'category must be GROCERY or FOOD' });
      update.category = category;
    }
    if (req.body.openingHours !== undefined) {
      const { value, error } = normalizeOpeningHours(req.body.openingHours);
      if (error) return res.status(400).json({ success: false, message: error });
      update.openingHours = value;
    }
    if (storeName !== undefined) update.storeName = storeName;
    if (storeType !== undefined) update.storeType = storeType;
    if (phone !== undefined) update.phone = phone;
    if (address !== undefined) update.address = address;
    if (city !== undefined) update.city = city;
    if (subcity !== undefined) update.subcity = subcity;
    if (woreda !== undefined) update.woreda = woreda;
    if (description !== undefined) update.description = description;

    await db.collection('stores').doc(storeDoc.id).set(update, { merge: true });
    res.json({ success: true, data: update });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/store/dashboard', verifyToken, async (req, res) => {
  try {
    const ordersSnap = await db.collection('orders').where('storeId', '==', req.userId).get();
    const orders = [];
    ordersSnap.forEach((doc) => orders.push({ id: doc.id, ...doc.data() }));
    orders.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const todayKey = addisDateKey(new Date());
    let todayOrders = 0, activeOrders = 0, completedOrders = 0, totalSpent = 0;
    orders.forEach((o) => {
      const createdKey = o.createdAt?.toDate ? addisDateKey(o.createdAt.toDate()) : null;
      if (createdKey === todayKey) todayOrders += 1;
      if (o.status === 'DELIVERED') {
        completedOrders += 1;
        totalSpent += o.totalAmount || 0;
      } else if (ACTIVE_ORDER_STATUSES.includes(o.status)) {
        activeOrders += 1;
      }
    });

    const recentOrders = await Promise.all(
      orders.slice(0, 10).map((o) => attachDriverInfo(o))
    );

    res.json({
      success: true,
      data: {
        stats: { todayOrders, activeOrders, completedOrders, totalSpent },
        recentOrders,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Order Routes ───────────────────────────────────────────────────────────

const ORDER_STATUS_FLOW = ['DRIVER_ASSIGNED', 'DRIVER_AT_STORE', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERED'];

// Base fare model: flat starting fee + per-km rate, with the fragile/refrigeration
// surcharges shown on the create-order form (+10%/+20%) and the current city surge
// multiplier applied on top. Shared by the live estimate and order creation itself,
// so what a store sees while filling out the form is what actually gets charged.
const BASE_FARE_ETB = 30;
const PER_KM_RATE_ETB = 8;

async function computeFareEstimate({ pickupLat, pickupLng, deliveryLat, deliveryLng, isFragile, requiresRefrigeration, city }) {
  const distanceKm = haversineKm(Number(pickupLat), Number(pickupLng), Number(deliveryLat), Number(deliveryLng));

  let subtotal = BASE_FARE_ETB + distanceKm * PER_KM_RATE_ETB;
  if (isFragile) subtotal *= 1.10;
  if (requiresRefrigeration) subtotal *= 1.20;

  const surge = await computeSurgeForCity(city || 'Addis Ababa');
  const totalAmount = Math.round(subtotal * surge.multiplier);

  const commissionDoc = await db.collection('commissionSettings').doc('default').get();
  const driverCommissionPercent = commissionDoc.exists ? (commissionDoc.data().driverCommissionPercent ?? 85) : 85;
  const driverFee = Math.round(totalAmount * (driverCommissionPercent / 100));
  const platformFee = totalAmount - driverFee;

  return { distanceKm: Math.round(distanceKm * 10) / 10, totalAmount, driverFee, platformFee, surge };
}

async function getRequestingStoreCity(userId) {
  const storeSnap = await db.collection('stores').where('userId', '==', userId).limit(1).get();
  return storeSnap.empty ? 'Addis Ababa' : (storeSnap.docs[0].data().city || 'Addis Ababa');
}

async function attachStoreName(order) {
  if (!order.storeId) return order;
  const storeSnap = await db.collection('stores').where('userId', '==', order.storeId).limit(1).get();
  return { ...order, store: { storeName: storeSnap.empty ? 'Store' : storeSnap.docs[0].data().storeName } };
}

async function attachDriverInfo(order) {
  if (!order.driverId) return order;
  const [driverDoc, userDoc] = await Promise.all([
    db.collection('drivers').doc(order.driverId).get(),
    db.collection('users').doc(order.driverId).get(),
  ]);
  if (!driverDoc.exists) return order;
  return {
    ...order,
    driver: {
      ...driverDoc.data(),
      user: userDoc.exists ? { fullName: userDoc.data().fullName, phone: userDoc.data().phone } : null,
    },
  };
}

app.post('/orders/estimate', verifyToken, async (req, res) => {
  try {
    const { pickupLat, pickupLng, deliveryLat, deliveryLng, isFragile, requiresRefrigeration } = req.body;
    if ([pickupLat, pickupLng, deliveryLat, deliveryLng].some((v) => v === undefined || v === null || v === '')) {
      return res.status(400).json({ success: false, message: 'Pickup and delivery coordinates are required' });
    }

    const city = await getRequestingStoreCity(req.userId);
    const estimate = await computeFareEstimate({ pickupLat, pickupLng, deliveryLat, deliveryLng, isFragile, requiresRefrigeration, city });

    res.json({ success: true, data: estimate });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/orders', verifyToken, async (req, res) => {
  try {
    const {
      pickupAddress, pickupNotes, deliveryAddress, deliveryNotes,
      pickupLat, pickupLng, deliveryLat, deliveryLng,
      recipientName, recipientPhone, description, weight,
      isFragile, requiresRefrigeration, paymentMethod,
    } = req.body;

    const city = await getRequestingStoreCity(req.userId);
    const { distanceKm, totalAmount, driverFee, platformFee, surge } = await computeFareEstimate({
      pickupLat, pickupLng, deliveryLat, deliveryLng, isFragile, requiresRefrigeration, city,
    });
    const orderNumber = String(Math.floor(100000 + Math.random() * 900000));

    const docRef = await db.collection('orders').add({
      storeId: req.userId,
      orderNumber,
      pickupAddress: pickupAddress || '',
      pickupNotes: pickupNotes || null,
      deliveryAddress: deliveryAddress || '',
      deliveryNotes: deliveryNotes || null,
      pickupLat: Number(pickupLat),
      pickupLng: Number(pickupLng),
      deliveryLat: Number(deliveryLat),
      deliveryLng: Number(deliveryLng),
      recipientName: recipientName || '',
      recipientPhone: recipientPhone || '',
      recipientPhoneNormalized: normalizeEthiopiaPhone(recipientPhone),
      description: description || '',
      weight: weight ? Number(weight) : null,
      isFragile: !!isFragile,
      requiresRefrigeration: !!requiresRefrigeration,
      paymentMethod: paymentMethod || 'CASH',
      distanceKm,
      totalAmount,
      driverFee,
      platformFee,
      surgeMultiplier: surge.multiplier,
      status: 'SEARCHING_DRIVER',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, data: { id: docRef.id, orderNumber, totalAmount } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/orders/:orderId', async (req, res) => {
  try {
    const doc = await db.collection('orders').doc(req.params.orderId).get();

    if (!doc.exists) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    let order = await attachStoreName({ id: doc.id, ...doc.data() });
    order = await attachDriverInfo(order);
    res.json({ success: true, data: order });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Public — powers the customer-facing tracking link (no login), same shape as
// GET /orders/:orderId above.
app.get('/track/:orderId', async (req, res) => {
  try {
    const doc = await db.collection('orders').doc(req.params.orderId).get();

    if (!doc.exists) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    let order = await attachStoreName({ id: doc.id, ...doc.data() });
    order = await attachDriverInfo(order);
    res.json({ success: true, data: order });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/orders/:orderId/accept', verifyToken, async (req, res) => {
  try {
    const orderRef = db.collection('orders').doc(req.params.orderId);

    const order = await db.runTransaction(async (tx) => {
      const doc = await tx.get(orderRef);
      if (!doc.exists) {
        const err = new Error('Order not found');
        err.status = 404;
        throw err;
      }
      const data = doc.data();
      if (data.status !== 'SEARCHING_DRIVER') {
        const err = new Error('This order has already been taken');
        err.status = 409;
        throw err;
      }

      let driverFee = data.driverFee;
      let distanceKm = data.distanceKm;
      if (driverFee == null || distanceKm == null) {
        const commissionDoc = await db.collection('commissionSettings').doc('default').get();
        const driverCommissionPercent = commissionDoc.exists
          ? (commissionDoc.data().driverCommissionPercent ?? 85)
          : 85;
        driverFee = driverFee ?? Math.round((data.totalAmount || 0) * (driverCommissionPercent / 100));
        distanceKm = distanceKm ?? (
          typeof data.pickupLat === 'number' && typeof data.deliveryLat === 'number'
            ? haversineKm(data.pickupLat, data.pickupLng, data.deliveryLat, data.deliveryLng)
            : null
        );
      }

      const update = {
        driverId: req.userId,
        status: 'DRIVER_ASSIGNED',
        driverFee,
        distanceKm,
        assignedAt: admin.firestore.FieldValue.serverTimestamp(),
      };
      tx.update(orderRef, update);
      return { id: doc.id, ...data, ...update };
    });

    const enriched = await attachStoreName(order);
    res.json({ success: true, data: enriched });
  } catch (err) {
    res.status(err.status || 400).json({ success: false, message: err.message || 'Failed to accept order' });
  }
});

app.post('/driver/orders/:orderId/reject', verifyToken, async (req, res) => {
  try {
    await db.collection('orders').doc(req.params.orderId).update({
      rejectedByDriverIds: admin.firestore.FieldValue.arrayUnion(req.userId),
    });
    res.json({ success: true, message: 'Order declined' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/orders/:orderId/status', verifyToken, async (req, res) => {
  try {
    const { status } = req.body;
    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();

    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();

    if (data.driverId !== req.userId) {
      return res.status(403).json({ success: false, message: 'Not assigned to this order' });
    }

    const currentIdx = ORDER_STATUS_FLOW.indexOf(data.status);
    const nextIdx = ORDER_STATUS_FLOW.indexOf(status);
    if (nextIdx === -1 || nextIdx !== currentIdx + 1) {
      return res.status(400).json({ success: false, message: 'Invalid status transition' });
    }

    const update = { status, updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    if (status === 'DELIVERED') update.deliveredAt = admin.firestore.FieldValue.serverTimestamp();

    await orderRef.update(update);

    if (status === 'DELIVERED') {
      // Roll up onto the driver's profile — /admin/drivers already sorts by this field,
      // and per-driver earnings elsewhere are computed live from orders, but the admin
      // leaderboard view needs a running total on the driver doc itself.
      await db.collection('drivers').doc(req.userId).update({
        totalEarnings: admin.firestore.FieldValue.increment(data.driverFee || 0),
        totalDeliveries: admin.firestore.FieldValue.increment(1),
      }).catch((err) => console.error('Driver earnings rollup failed:', err.message));

      await createNotification(req.userId, {
        type: 'ORDER_DELIVERED',
        title: 'Delivery completed',
        titleAm: 'ማድረስ ተጠናቅቋል',
        body: `You earned ETB ${(data.driverFee || 0).toFixed(2)} for this delivery.`,
        bodyAm: `ለዚህ ማድረስ ${(data.driverFee || 0).toFixed(2)} ብር አግኝተዋል።`,
      }).catch((err) => console.error('Notification create failed:', err.message));
    }

    res.json({ success: true, data: { status } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/orders/:orderId/review', verifyToken, async (req, res) => {
  try {
    const { rating, comment } = req.body;
    const ratingNum = Number(rating);
    if (!ratingNum || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({ success: false, message: 'rating must be between 1 and 5' });
    }

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();

    if (data.driverId !== req.userId) {
      return res.status(403).json({ success: false, message: 'Not assigned to this order' });
    }
    if (data.status !== 'DELIVERED') {
      return res.status(400).json({ success: false, message: 'Order must be delivered before it can be reviewed' });
    }
    if (data.review) {
      return res.status(400).json({ success: false, message: 'This order has already been reviewed' });
    }

    const review = { rating: ratingNum, comment: comment || null, createdAt: admin.firestore.FieldValue.serverTimestamp() };
    await orderRef.update({ review });

    // Roll the new rating into the driver's running average.
    await db.runTransaction(async (tx) => {
      const driverRef = db.collection('drivers').doc(req.userId);
      const driverDoc = await tx.get(driverRef);
      const current = driverDoc.data() || {};
      const prevCount = current.ratingCount || 0;
      const prevRating = current.rating || 0;
      const newCount = prevCount + 1;
      const newRating = (prevRating * prevCount + ratingNum) / newCount;
      tx.update(driverRef, { rating: newRating, ratingCount: newCount });
    }).catch((err) => console.error('Driver rating rollup failed:', err.message));

    res.json({ success: true, message: 'Review submitted' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

const CANCELLABLE_STATUSES = ['SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_AT_STORE', 'PICKED_UP', 'IN_TRANSIT'];

app.post('/orders/:orderId/cancel', verifyToken, async (req, res) => {
  try {
    const { reason } = req.body;
    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();

    if (data.driverId !== req.userId && data.storeId !== req.userId) {
      return res.status(403).json({ success: false, message: 'Not authorized to cancel this order' });
    }
    if (!CANCELLABLE_STATUSES.includes(data.status)) {
      return res.status(400).json({ success: false, message: `Order cannot be cancelled from status ${data.status}` });
    }

    await orderRef.update({
      status: 'CANCELLED',
      cancelReason: reason || null,
      cancelledBy: req.userId,
      cancelledAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, message: 'Order cancelled' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/orders', verifyToken, async (req, res) => {
  try {
    const userDoc = await db.collection('users').doc(req.userId).get();
    const role = userDoc.exists ? userDoc.data().role : null;
    const filterField = role === 'DRIVER' ? 'driverId' : 'storeId';

    // Single equality filter only — no orderBy/second filter in the Firestore query itself,
    // since combining them requires a manually-created composite index. Filtering and sorting
    // happen in memory instead, which is fine at this collection's current scale.
    const snapshot = await db.collection('orders').where(filterField, '==', req.userId).get();

    let orders = [];
    snapshot.forEach(doc => {
      orders.push({ id: doc.id, ...doc.data() });
    });

    const statusParam = req.query.status;
    const statuses = typeof statusParam === 'string' && statusParam
      ? statusParam.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    if (statuses.length > 0) {
      orders = orders.filter((o) => statuses.includes(o.status));
    }

    orders.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const total = orders.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 20);
    const start = (page - 1) * limit;
    const paged = orders.slice(start, start + limit);

    res.json({
      success: true,
      data: {
        orders: paged,
        pagination: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Customer Routes ────────────────────────────────────────────────────────
// Customers sign in with phone OTP (same /auth/otp/* flow as everyone else) and
// see the orders where they are the recipient. Ownership is the order's
// recipientPhoneNormalized matching the customer's own phone.

const requireCustomer = async (req, res) => {
  const userDoc = await db.collection('users').doc(req.userId).get();
  if (!userDoc.exists || userDoc.data().role !== 'CUSTOMER') {
    res.status(403).json({ success: false, message: 'Customer account required' });
    return null;
  }
  const phone = normalizeEthiopiaPhone(userDoc.data().phone);
  if (!phone) {
    res.status(400).json({ success: false, message: 'Account has no phone number' });
    return null;
  }
  return phone;
};

app.get('/customer/orders', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const snapshot = await db.collection('orders').where('recipientPhoneNormalized', '==', phone).get();
    const orders = [];
    snapshot.forEach((doc) => orders.push({ id: doc.id, ...doc.data() }));
    orders.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    res.json({ success: true, data: { orders } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/customer/orders/:orderId/review', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const ratingNum = Number(req.body.rating);
    if (!ratingNum || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({ success: false, message: 'rating must be between 1 and 5' });
    }

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();

    if (data.recipientPhoneNormalized !== phone) {
      return res.status(403).json({ success: false, message: 'This order is not yours to review' });
    }
    if (data.status !== 'DELIVERED') {
      return res.status(400).json({ success: false, message: 'Order must be delivered before it can be reviewed' });
    }
    if (data.customerReview) {
      return res.status(400).json({ success: false, message: 'You have already reviewed this order' });
    }

    const comment = typeof req.body.comment === 'string' ? req.body.comment.trim().slice(0, 500) : '';
    await orderRef.update({
      customerReview: { rating: ratingNum, comment: comment || null, createdAt: admin.firestore.FieldValue.serverTimestamp() },
    });

    if (data.driverId) {
      await db.runTransaction(async (tx) => {
        const driverRef = db.collection('drivers').doc(data.driverId);
        const driverDoc = await tx.get(driverRef);
        const current = driverDoc.data() || {};
        const prevCount = current.ratingCount || 0;
        const prevRating = current.rating || 0;
        const newCount = prevCount + 1;
        tx.update(driverRef, { rating: (prevRating * prevCount + ratingNum) / newCount, ratingCount: newCount });
      }).catch((err) => console.error('Driver rating rollup failed:', err.message));
    }

    res.json({ success: true, message: 'Thanks for your review' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Marketplace (grocery and food) ─────────────────────────────────────────
// One catalog, cart and checkout for both categories. Prices always come from
// the catalog on the server; the client only sends item IDs, quantities and options.
// Delivery fares reuse computeFareEstimate, so driver earnings are unchanged.

const STORE_CATEGORIES = ['GROCERY', 'FOOD'];
// Payment methods and their on/off switches live in paymentSettings/default, so they
// can be turned on from the admin panel without a deploy. Only cash starts enabled.
const DEFAULT_PAYMENT_METHODS = {
  CASH: { label: 'Cash on delivery', enabled: true },
  TELEBIRR: { label: 'Telebirr', enabled: false },
  CBE_BIRR: { label: 'CBE Birr', enabled: false },
  CHAPA: { label: 'Chapa', enabled: false },
  CARD: { label: 'Card', enabled: false },
};

async function getPaymentMethods() {
  const doc = await db.collection('paymentSettings').doc('default').get();
  const saved = doc.exists ? (doc.data().methods || {}) : {};
  return Object.fromEntries(
    Object.entries(DEFAULT_PAYMENT_METHODS).map(([code, def]) => [
      code,
      { code, label: def.label, enabled: saved[code]?.enabled ?? def.enabled },
    ])
  );
}
const MAX_CART_LINES = 50;
// Commission the platform keeps from goods sales. Overridable per store (stores.commissionPercent).
const DEFAULT_STORE_COMMISSION_PERCENT = 15;
// Driver is released this many minutes before the food is ready, so they arrive on time.
const FOOD_DRIVE_LEAD_MINUTES = 10;
const MAX_QUANTITY = 50;

const normalizeCategory = (value) => {
  const v = String(value || '').trim().toUpperCase();
  return STORE_CATEGORIES.includes(v) ? v : null;
};

const roundMoney = (n) => Math.round(n * 100) / 100;

// Stores created before categories existed are grocery stores.
const storeCategoryOf = (storeData) => storeData.category || 'GROCERY';

// Opening hours: one entry per weekday, times in Addis Ababa time (UTC+3, no DST).
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

const normalizeOpeningHours = (input) => {
  if (input === null) return { value: null };
  if (typeof input !== 'object') return { error: 'openingHours must be an object keyed by day' };
  const value = {};
  for (const day of WEEKDAY_KEYS) {
    const entry = input[day];
    if (!entry || typeof entry !== 'object') return { error: `Hours for ${day} are required` };
    if (entry.closed) {
      value[day] = { closed: true };
      continue;
    }
    if (!HH_MM.test(entry.open || '') || !HH_MM.test(entry.close || '')) {
      return { error: `Hours for ${day} need open and close times as HH:MM` };
    }
    value[day] = { closed: false, open: entry.open, close: entry.close };
  }
  return { value };
};

// Stores with no hours set are treated as open (stores created before hours existed).
const isStoreOpen = (storeData, now = new Date()) => {
  const hours = storeData.openingHours;
  if (!hours) return true;
  const local = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const day = hours[WEEKDAY_KEYS[local.getUTCDay()]];
  if (!day || day.closed) return false;
  const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const open = toMinutes(day.open);
  const close = toMinutes(day.close);
  // A close time earlier than the open time means the store closes after midnight.
  return close > open ? minutes >= open && minutes < close : minutes >= open || minutes < close;
};

const validateCatalogItem = (body) => {
  const name = String(body.name || '').trim();
  const price = Number(body.price);
  if (!name) return 'Item name is required';
  if (!Number.isFinite(price) || price <= 0) return 'Price must be greater than 0';
  if (body.options !== undefined && !Array.isArray(body.options)) return 'options must be a list';
  for (const opt of body.options || []) {
    if (!opt || !opt.name || !Array.isArray(opt.choices) || opt.choices.length === 0) {
      return 'Each option needs a name and at least one choice';
    }
    for (const choice of opt.choices) {
      if (!choice || !choice.name || !Number.isFinite(Number(choice.priceDelta ?? 0))) {
        return 'Each choice needs a name and a numeric priceDelta';
      }
    }
  }
  return null;
};

const catalogItemDoc = (body) => ({
  name: String(body.name).trim(),
  description: body.description ? String(body.description).trim() : null,
  price: roundMoney(Number(body.price)),
  label: body.label ? String(body.label).trim() : null,
  available: body.available !== false,
  photoUrl: body.photoUrl || null,
  options: (body.options || []).map((opt) => ({
    name: String(opt.name).trim(),
    required: !!opt.required,
    choices: opt.choices.map((choice) => ({
      name: String(choice.name).trim(),
      priceDelta: roundMoney(Number(choice.priceDelta ?? 0)),
    })),
  })),
});

const catalogRef = (storeDocId) => db.collection('stores').doc(storeDocId).collection('catalogItems');

// ─── Store catalog (store owner) ─────────────────────────────────────────────

app.get('/store/catalog', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const snap = await catalogRef(storeDoc.id).get();
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ success: true, data: { category: storeCategoryOf(storeDoc.data()), items } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/store/catalog', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const error = validateCatalogItem(req.body);
    if (error) return res.status(400).json({ success: false, message: error });

    const docRef = await catalogRef(storeDoc.id).add({
      ...catalogItemDoc(req.body),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true, data: { id: docRef.id } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/store/catalog/:itemId', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const itemRef = catalogRef(storeDoc.id).doc(req.params.itemId);
    const existing = await itemRef.get();
    if (!existing.exists) return res.status(404).json({ success: false, message: 'Item not found' });

    const merged = { ...existing.data(), ...req.body };
    const error = validateCatalogItem(merged);
    if (error) return res.status(400).json({ success: false, message: error });

    await itemRef.update({
      ...catalogItemDoc(merged),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.delete('/store/catalog/:itemId', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    await catalogRef(storeDoc.id).doc(req.params.itemId).delete();
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Bulk import from a spreadsheet. Rows match by sku: a known sku updates that
// product (options are kept), anything else creates a new product.
app.post('/store/catalog/import', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const rows = req.body.rows;
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ success: false, message: 'No rows to import' });
    if (rows.length > 2000) return res.status(400).json({ success: false, message: 'Import at most 2000 rows at a time' });

    const ref = catalogRef(storeDoc.id);
    const existing = await ref.get();
    const bySku = {};
    existing.forEach((d) => {
      if (d.data().sku) bySku[d.data().sku] = d.id;
    });

    const parseAvailable = (value) => !['no', 'false', '0'].includes(String(value ?? '').trim().toLowerCase());
    const errors = [];
    const ops = [];
    const seenSkus = new Set();
    const now = admin.firestore.FieldValue.serverTimestamp();

    rows.forEach((row, i) => {
      const rowNumber = i + 1;
      const body = {
        name: row.name,
        price: row.price,
        label: row.section,
        description: row.description,
        available: parseAvailable(row.available),
      };
      const error = validateCatalogItem(body);
      if (error) return errors.push({ row: rowNumber, message: error });

      const sku = row.sku ? String(row.sku).trim() : null;
      if (sku && seenSkus.has(sku)) return errors.push({ row: rowNumber, message: `Duplicate sku ${sku} in this file` });
      if (sku) seenSkus.add(sku);

      // options are not in the spreadsheet, so updates leave them as they are.
      const { options, ...fields } = catalogItemDoc(body);
      if (sku && bySku[sku]) {
        ops.push({ kind: 'update', ref: ref.doc(bySku[sku]), data: { ...fields, sku, updatedAt: now } });
      } else {
        const newRef = ref.doc();
        if (sku) bySku[sku] = newRef.id;
        ops.push({ kind: 'create', ref: newRef, data: { ...catalogItemDoc(body), sku, createdAt: now, updatedAt: now } });
      }
    });

    let created = 0;
    let updated = 0;
    for (let i = 0; i < ops.length; i += 400) {
      const batch = db.batch();
      ops.slice(i, i + 400).forEach((op) => {
        if (op.kind === 'create') {
          batch.set(op.ref, op.data);
          created++;
        } else {
          batch.update(op.ref, op.data);
          updated++;
        }
      });
      await batch.commit();
    }

    res.json({ success: true, data: { created, updated, errors } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Public browsing (no login) ──────────────────────────────────────────────

app.get('/marketplace/stores', async (req, res) => {
  try {
    const category = normalizeCategory(req.query.category);
    if (!category) return res.status(400).json({ success: false, message: 'category must be GROCERY or FOOD' });

    const snap = await db.collection('stores').where('status', '==', 'ACTIVE').get();
    const stores = snap.docs
      .map((d) => ({ id: d.id, data: d.data() }))
      .filter(({ data }) => storeCategoryOf(data) === category)
      .map(({ id, data }) => ({
        id,
        storeName: data.storeName,
        storeType: data.storeType || null,
        category: storeCategoryOf(data),
        address: data.address || null,
        city: data.city || null,
        subcity: data.subcity || null,
        description: data.description || null,
        lat: data.lat ?? null,
        lng: data.lng ?? null,
        openingHours: data.openingHours || null,
        isOpenNow: isStoreOpen(data),
      }))
      .sort((a, b) => a.storeName.localeCompare(b.storeName));
    res.json({ success: true, data: { category, stores } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/marketplace/stores/:storeId/catalog', async (req, res) => {
  try {
    const storeDoc = await db.collection('stores').doc(req.params.storeId).get();
    if (!storeDoc.exists || storeDoc.data().status !== 'ACTIVE') {
      return res.status(404).json({ success: false, message: 'Store not found' });
    }
    const snap = await catalogRef(storeDoc.id).get();
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ success: true, data: { store: { id: storeDoc.id, storeName: storeDoc.data().storeName, category: storeCategoryOf(storeDoc.data()), openingHours: storeDoc.data().openingHours || null, isOpenNow: isStoreOpen(storeDoc.data()) }, items } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Cart and checkout (customers) ───────────────────────────────────────────

// Checks each line against the live catalog and returns the priced lines.
// Throws a message that is safe to show the customer.
async function priceCart(storeDocId, lines) {
  if (!Array.isArray(lines) || lines.length === 0) throw new Error('Your cart is empty');
  if (lines.length > MAX_CART_LINES) throw new Error(`A cart can hold at most ${MAX_CART_LINES} different items`);

  const priced = [];
  for (const line of lines) {
    const quantity = Math.floor(Number(line.quantity));
    if (!line.itemId || !Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new Error(`Each item needs a quantity from 1 to ${MAX_QUANTITY}`);
    }

    const itemDoc = await catalogRef(storeDocId).doc(line.itemId).get();
    if (!itemDoc.exists) throw new Error('An item in your cart is no longer on the menu');
    const item = itemDoc.data();
    if (!item.available) throw new Error(`${item.name} is currently unavailable`);

    const chosen = line.options && typeof line.options === 'object' ? line.options : {};
    const optionNames = (item.options || []).map((o) => o.name);
    for (const key of Object.keys(chosen)) {
      if (!optionNames.includes(key)) throw new Error(`Unknown option "${key}" for ${item.name}`);
    }

    let unitPrice = item.price;
    const optionLabels = [];
    for (const opt of item.options || []) {
      const pick = chosen[opt.name];
      if (!pick) {
        if (opt.required) throw new Error(`Choose ${opt.name} for ${item.name}`);
        continue;
      }
      const choice = opt.choices.find((c) => c.name === pick);
      if (!choice) throw new Error(`"${pick}" is not a choice for ${opt.name} on ${item.name}`);
      unitPrice += choice.priceDelta;
      optionLabels.push(`${opt.name}: ${choice.name}`);
    }

    unitPrice = roundMoney(unitPrice);
    priced.push({
      itemId: line.itemId,
      name: item.name,
      quantity,
      options: chosen,
      optionLabels,
      unitPrice,
      lineTotal: roundMoney(unitPrice * quantity),
    });
  }

  const subtotal = roundMoney(priced.reduce((sum, l) => sum + l.lineTotal, 0));
  return { lines: priced, subtotal };
}

app.get('/cart', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const cartDoc = await db.collection('carts').doc(req.userId).get();
    if (!cartDoc.exists) return res.json({ success: true, data: { storeId: null, lines: [], subtotal: 0 } });

    const { storeDocId, lines } = cartDoc.data();
    try {
      const priced = await priceCart(storeDocId, lines);
      res.json({ success: true, data: { storeId: storeDocId, ...priced } });
    } catch (err) {
      // Stale cart (an item was removed or made unavailable): tell the customer, don't fail the page.
      res.json({ success: true, data: { storeId: storeDocId, lines: [], subtotal: 0, problem: err.message } });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Replaces the cart. A cart holds items from one store only.
app.put('/cart', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const { storeId, lines } = req.body;
    if (!storeId) return res.status(400).json({ success: false, message: 'storeId is required' });

    const storeDoc = await db.collection('stores').doc(storeId).get();
    if (!storeDoc.exists || storeDoc.data().status !== 'ACTIVE') {
      return res.status(400).json({ success: false, message: 'This store is not taking orders' });
    }
    if (!isStoreOpen(storeDoc.data())) {
      return res.status(400).json({ success: false, code: 'STORE_CLOSED', message: 'This store is closed right now' });
    }

    const priced = await priceCart(storeId, lines);
    await db.collection('carts').doc(req.userId).set({
      storeDocId: storeId,
      lines: lines.map((l) => ({ itemId: l.itemId, quantity: Math.floor(Number(l.quantity)), options: l.options || {} })),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true, data: { storeId, ...priced } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.delete('/cart', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    await db.collection('carts').doc(req.userId).delete();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Puts a past order back in the basket. Keeps only the items the store still sells,
// with options that still exist, and reports the rest as skipped.
// Customers can cancel only before the store accepts. After that the store has started the order.
app.post('/customer/orders/:orderId/cancel', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();
    if (data.recipientPhoneNormalized !== phone) return res.status(403).json({ success: false, message: 'This order is not yours' });
    if (data.status !== 'PENDING_STORE') {
      return res.status(400).json({ success: false, code: 'CANNOT_CANCEL', message: 'The store has already accepted this order, so it cannot be cancelled here' });
    }

    await orderRef.update({
      status: 'CANCELLED',
      cancelReason: req.body?.reason ? String(req.body.reason).slice(0, 200) : 'Cancelled by customer',
      cancelledBy: req.userId,
      cancelledAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true, data: { status: 'CANCELLED' } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/customer/orders/:orderId/reorder', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const doc = await db.collection('orders').doc(req.params.orderId).get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();
    if (data.recipientPhoneNormalized !== phone) return res.status(403).json({ success: false, message: 'This order is not yours' });
    if (!data.storeDocId) return res.status(400).json({ success: false, message: 'This order cannot be ordered again' });

    const storeDoc = await db.collection('stores').doc(data.storeDocId).get();
    if (!storeDoc.exists || storeDoc.data().status !== 'ACTIVE') {
      return res.status(400).json({ success: false, message: 'This store is not taking orders' });
    }
    if (!isStoreOpen(storeDoc.data())) {
      return res.status(400).json({ success: false, code: 'STORE_CLOSED', message: 'This store is closed right now' });
    }

    const kept = [];
    const skipped = [];
    for (const line of data.items || []) {
      const itemDoc = await catalogRef(data.storeDocId).doc(line.itemId).get();
      if (!itemDoc.exists || !itemDoc.data().available) {
        skipped.push({ name: line.name, reason: 'unavailable' });
        continue;
      }
      const item = itemDoc.data();
      const options = line.options || {};
      const optionsStillExist = Object.entries(options).every(([name, choice]) =>
        (item.options || []).some((o) => o.name === name && o.choices.some((c) => c.name === choice))
      );
      if (!optionsStillExist) {
        skipped.push({ name: line.name, reason: 'options changed' });
        continue;
      }
      kept.push({ itemId: line.itemId, quantity: Math.min(MAX_QUANTITY, Math.max(1, Math.floor(Number(line.quantity)) || 1)), options });
    }

    if (kept.length === 0) {
      return res.status(400).json({ success: false, message: 'None of the items from this order are available now', data: { skipped } });
    }

    const priced = await priceCart(data.storeDocId, kept);
    await db.collection('carts').doc(req.userId).set({
      storeDocId: data.storeDocId,
      lines: kept,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true, data: { storeId: data.storeDocId, ...priced, skipped } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/customer/checkout', verifyToken, async (req, res) => {
  try {
    const phone = await requireCustomer(req, res);
    if (!phone) return;

    const { deliveryAddress, deliveryNotes, deliveryLat, deliveryLng } = req.body;
    if (!deliveryAddress || deliveryLat == null || deliveryLng == null) {
      return res.status(400).json({ success: false, message: 'Delivery address and location are required' });
    }

    const method = String(req.body.paymentMethod || 'CASH').toUpperCase();
    const methods = await getPaymentMethods();
    if (!methods[method]) {
      return res.status(400).json({ success: false, message: 'Unknown payment method' });
    }
    if (!methods[method].enabled) {
      return res.status(400).json({ success: false, code: 'PAYMENT_COMING_SOON', message: `${methods[method].label} is coming soon. Please choose cash on delivery.` });
    }

    const cartDoc = await db.collection('carts').doc(req.userId).get();
    if (!cartDoc.exists) return res.status(400).json({ success: false, message: 'Your cart is empty' });
    const { storeDocId, lines } = cartDoc.data();

    const storeDoc = await db.collection('stores').doc(storeDocId).get();
    if (!storeDoc.exists || storeDoc.data().status !== 'ACTIVE') {
      return res.status(400).json({ success: false, message: 'This store is not taking orders' });
    }
    const store = storeDoc.data();
    if (!isStoreOpen(store)) {
      return res.status(400).json({ success: false, code: 'STORE_CLOSED', message: 'This store is closed right now' });
    }

    const priced = await priceCart(storeDocId, lines);
    const fare = await computeFareEstimate({
      pickupLat: store.lat, pickupLng: store.lng,
      deliveryLat, deliveryLng,
      isFragile: false, requiresRefrigeration: false,
      city: store.city,
    });

    const customer = (await db.collection('users').doc(req.userId).get()).data();
    const commissionPercent = Number(store.commissionPercent ?? DEFAULT_STORE_COMMISSION_PERCENT);
    const storeCommission = roundMoney(priced.subtotal * commissionPercent / 100);
    const storePayout = roundMoney(priced.subtotal - storeCommission);
    const orderNumber = String(Math.floor(100000 + Math.random() * 900000));
    const grandTotal = roundMoney(priced.subtotal + fare.totalAmount);

    const docRef = await db.collection('orders').add({
      orderType: storeCategoryOf(store),
      storeId: store.userId,
      storeDocId,
      customerUid: req.userId,
      orderNumber,
      pickupAddress: store.address || '',
      pickupLat: Number(store.lat),
      pickupLng: Number(store.lng),
      deliveryAddress,
      deliveryNotes: deliveryNotes || null,
      deliveryLat: Number(deliveryLat),
      deliveryLng: Number(deliveryLng),
      recipientName: customer.fullName || '',
      recipientPhone: customer.phone || '',
      recipientPhoneNormalized: normalizeEthiopiaPhone(customer.phone),
      items: priced.lines,
      subtotal: priced.subtotal,
      // totalAmount stays the delivery fare, so driver earnings keep working as before.
      totalAmount: fare.totalAmount,
      driverFee: fare.driverFee,
      platformFee: fare.platformFee,
      distanceKm: fare.distanceKm,
      surgeMultiplier: fare.surge.multiplier,
      grandTotal,
      storeCommissionPercent: commissionPercent,
      storeCommission,
      storePayout,
      payoutStatus: 'UNPAID',
      paymentMethod: method,
      paymentStatus: 'UNPAID',
      status: 'PENDING_STORE',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    await db.collection('carts').doc(req.userId).delete();
    res.json({ success: true, data: { id: docRef.id, orderNumber, grandTotal, status: 'PENDING_STORE' } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Which payment methods checkout offers. Customers see "coming soon" for disabled ones.
app.get('/payment-methods', async (req, res) => {
  try {
    const methods = await getPaymentMethods();
    res.json({ success: true, data: { methods: Object.values(methods).map((m) => ({ code: m.code, label: m.label, available: m.enabled })) } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Store decisions on marketplace orders ───────────────────────────────────

app.post('/store/orders/:orderId/accept', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();
    if (data.storeId !== req.userId) return res.status(403).json({ success: false, message: 'Not your order' });
    if (data.status !== 'PENDING_STORE') {
      return res.status(400).json({ success: false, message: 'This order is not waiting for the store' });
    }

    const prepMinutes = Math.max(0, Math.min(180, Math.floor(Number(req.body.prepMinutes ?? 0)) || 0));
    const readyAt = new Date(Date.now() + prepMinutes * 60 * 1000);
    // Food waits in PREPARING; releaseFoodOrders sends a driver shortly before readyAt.
    // Grocery goes straight to driver search.
    const status = data.orderType === 'FOOD' ? 'PREPARING' : 'SEARCHING_DRIVER';
    await orderRef.update({
      status,
      prepMinutes,
      readyAt: admin.firestore.Timestamp.fromDate(readyAt),
      acceptedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true, data: { status, readyAt } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Kitchen running late (or early): the new ready time moves the driver release with it.
app.patch('/store/orders/:orderId/prep-time', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();
    if (data.storeId !== req.userId) return res.status(403).json({ success: false, message: 'Not your order' });
    if (data.status !== 'PREPARING') {
      return res.status(400).json({ success: false, message: 'Prep time can only change while the order is being prepared' });
    }

    const prepMinutes = Math.max(0, Math.min(180, Math.floor(Number(req.body.prepMinutes)) || 0));
    const readyAt = new Date(Date.now() + prepMinutes * 60 * 1000);
    await orderRef.update({
      prepMinutes,
      readyAt: admin.firestore.Timestamp.fromDate(readyAt),
      prepUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true, data: { readyAt } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.post('/store/orders/:orderId/decline', verifyToken, async (req, res) => {
  try {
    const storeDoc = await getStoreDocByUserId(req.userId);
    if (!storeDoc) return res.status(404).json({ success: false, message: 'Store profile not found' });

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const doc = await orderRef.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    const data = doc.data();
    if (data.storeId !== req.userId) return res.status(403).json({ success: false, message: 'Not your order' });
    if (data.status !== 'PENDING_STORE') {
      return res.status(400).json({ success: false, message: 'This order is not waiting for the store' });
    }

    await orderRef.update({
      status: 'DECLINED',
      declineReason: req.body.reason ? String(req.body.reason).slice(0, 200) : null,
      declinedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Payment method switches (admin) ─────────────────────────────────────────

app.get('/admin/payment-methods', async (req, res) => {
  try {
    const methods = await getPaymentMethods();
    res.json({ success: true, data: { methods: Object.values(methods) } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/admin/payment-methods/:code', async (req, res) => {
  try {
    const code = String(req.params.code || '').toUpperCase();
    if (!DEFAULT_PAYMENT_METHODS[code]) return res.status(404).json({ success: false, message: 'Unknown payment method' });
    if (typeof req.body.enabled !== 'boolean') return res.status(400).json({ success: false, message: 'enabled must be true or false' });

    await db.collection('paymentSettings').doc('default').set({
      methods: { [code]: { enabled: req.body.enabled, updatedAt: admin.firestore.FieldValue.serverTimestamp(), updatedBy: req.userId } },
    }, { merge: true });
    res.json({ success: true, data: { code, enabled: req.body.enabled } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Store payouts (admin) ───────────────────────────────────────────────────

app.get('/admin/payouts', async (req, res) => {
  try {
    const snap = await db.collection('storePayouts').get();
    const payouts = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
      .slice(0, 200);
    res.json({ success: true, data: { payouts } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/admin/payouts/:payoutId/paid', async (req, res) => {
  try {
    const ref = db.collection('storePayouts').doc(req.params.payoutId);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ success: false, message: 'Payout not found' });
    if (doc.data().status === 'PAID') return res.status(400).json({ success: false, message: 'Already paid' });

    await ref.update({
      status: 'PAID',
      paidAt: admin.firestore.FieldValue.serverTimestamp(),
      paidBy: req.userId,
    });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Upload Routes ──────────────────────────────────────────────────────────

app.post('/upload/order/:orderId/cargo', verifyToken, async (req, res) => {
  try {
    const { buffer, mimetype } = await parseSingleFileUpload(req);

    const orderRef = db.collection('orders').doc(req.params.orderId);
    const orderDoc = await orderRef.get();
    if (!orderDoc.exists) return res.status(404).json({ success: false, message: 'Order not found' });
    if (orderDoc.data().driverId !== req.userId) {
      return res.status(403).json({ success: false, message: 'Not assigned to this order' });
    }

    const path = `orders/${req.params.orderId}/pod-${uuidv4()}.jpg`;
    const url = await uploadImageBuffer(buffer, mimetype || 'image/jpeg', path);

    await orderRef.update({ podPhotoUrl: url });

    res.json({ success: true, data: { url } });
  } catch (err) {
    console.error('Cargo upload error:', err.message);
    res.status(400).json({ success: false, message: err.message || 'Upload failed' });
  }
});

app.post('/upload/avatar', verifyToken, async (req, res) => {
  try {
    const { buffer, mimetype } = await parseSingleFileUpload(req);

    const path = `avatars/${req.userId}-${uuidv4()}.jpg`;
    const url = await uploadImageBuffer(buffer, mimetype || 'image/jpeg', path);

    await db.collection('drivers').doc(req.userId).set({ profilePhotoUrl: url }, { merge: true });
    await db.collection('users').doc(req.userId).set({ profilePhotoUrl: url }, { merge: true });

    res.json({ success: true, data: { avatarUrl: url } });
  } catch (err) {
    console.error('Avatar upload error:', err.message);
    res.status(400).json({ success: false, message: err.message || 'Upload failed' });
  }
});

app.get('/files/*', async (req, res) => {
  try {
    const filePath = req.params[0];
    const bucket = admin.storage().bucket();
    const file = bucket.file(filePath);

    const [exists] = await file.exists();
    if (!exists) return res.status(404).json({ success: false, message: 'File not found' });

    const [metadata] = await file.getMetadata();
    res.setHeader('Content-Type', metadata.contentType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    file.createReadStream()
      .on('error', (err) => {
        console.error('File stream error:', err.message);
        if (!res.headersSent) res.status(500).end();
      })
      .pipe(res);
  } catch (err) {
    console.error('File serve error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Notification Routes ────────────────────────────────────────────────────

async function createNotification(userId, { type, title, titleAm, body, bodyAm }) {
  await db.collection('notifications').add({
    userId, type, title, titleAm: titleAm || null, body, bodyAm: bodyAm || null,
    isRead: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

app.get('/notifications', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('notifications').where('userId', '==', req.userId).get();

    let notifications = [];
    snapshot.forEach(doc => notifications.push({ id: doc.id, ...doc.data() }));

    notifications.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const limit = Math.max(1, parseInt(req.query.limit, 10) || 30);
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    notifications = notifications.slice(0, limit);

    res.json({ success: true, data: { notifications, unreadCount } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/notifications/read-all', verifyToken, async (req, res) => {
  try {
    // Single equality filter only, then filter unread in memory — chaining a second
    // .where() here would need a manually-created composite index.
    const snapshot = await db.collection('notifications').where('userId', '==', req.userId).get();

    const batch = db.batch();
    snapshot.forEach(doc => {
      if (doc.data().isRead === false) batch.update(doc.ref, { isRead: true });
    });
    await batch.commit();

    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/notifications/:notificationId/read', verifyToken, async (req, res) => {
  try {
    const notifRef = db.collection('notifications').doc(req.params.notificationId);
    const notifDoc = await notifRef.get();
    if (!notifDoc.exists) return res.status(404).json({ success: false, message: 'Notification not found' });
    if (notifDoc.data().userId !== req.userId) {
      return res.status(403).json({ success: false, message: 'Not your notification' });
    }

    await notifRef.update({ isRead: true });
    res.json({ success: true, message: 'Marked as read' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Admin Routes ───────────────────────────────────────────────────────────

const ACTIVE_ORDER_STATUSES = ['SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_AT_STORE', 'PICKED_UP', 'IN_TRANSIT'];

// Addis Ababa is UTC+3 with no DST — used everywhere else in this file for
// day/hour bucketing so "today" lines up with the driver's actual local day
// rather than the server's UTC day.
function addisDateKey(date) {
  const shifted = new Date(date.getTime() + ETHIOPIA_UTC_OFFSET_HOURS * 3600 * 1000);
  return shifted.toISOString().slice(0, 10); // YYYY-MM-DD in Addis-local terms
}

app.get('/admin/dashboard', verifyToken, async (req, res) => {
  try {
    const [driversSnapshot, storesSnapshot, ordersSnapshot] = await Promise.all([
      db.collection('drivers').get(),
      db.collection('stores').get(),
      db.collection('orders').get(),
    ]);

    const todayKey = addisDateKey(new Date());
    let onlineDrivers = 0, pendingDrivers = 0;
    driversSnapshot.forEach((doc) => {
      const status = doc.data().status;
      if (status === 'ONLINE') onlineDrivers += 1;
      if (status === 'PENDING') pendingDrivers += 1;
    });

    let totalRevenue = 0, todayRevenue = 0, activeOrders = 0, completedOrders = 0;
    ordersSnapshot.forEach((doc) => {
      const o = doc.data();
      totalRevenue += o.totalAmount || 0;
      if (o.status === 'DELIVERED') {
        completedOrders += 1;
        const deliveredKey = o.deliveredAt?.toDate ? addisDateKey(o.deliveredAt.toDate()) : null;
        if (deliveredKey === todayKey) todayRevenue += o.totalAmount || 0;
      } else if (ACTIVE_ORDER_STATUSES.includes(o.status)) {
        activeOrders += 1;
      }
    });

    res.json({
      success: true,
      data: {
        drivers: { total: driversSnapshot.size, online: onlineDrivers, pending: pendingDrivers },
        stores: { total: storesSnapshot.size },
        orders: { total: ordersSnapshot.size, active: activeOrders, completed: completedOrders },
        revenue: { total: totalRevenue, today: todayRevenue },
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/analytics', verifyToken, async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query.period, 10) || 7));

    const dayKeys = [];
    for (let i = days - 1; i >= 0; i--) {
      dayKeys.push(addisDateKey(new Date(Date.now() - i * 24 * 3600 * 1000)));
    }
    const byDay = Object.fromEntries(dayKeys.map((k) => [k, { orders: 0, revenue: 0, newDrivers: 0 }]));
    const dayLabel = (key) => {
      const [y, m, d] = key.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    };

    const [ordersSnapshot, driversSnapshot] = await Promise.all([
      db.collection('orders').get(),
      db.collection('drivers').get(),
    ]);

    let totalRevenue = 0;
    ordersSnapshot.forEach((doc) => {
      const o = doc.data();
      if (!o.createdAt?.toDate) return;
      const key = addisDateKey(o.createdAt.toDate());
      if (!byDay[key]) return;
      byDay[key].orders += 1;
      if (o.status === 'DELIVERED') {
        byDay[key].revenue += o.totalAmount || 0;
        totalRevenue += o.totalAmount || 0;
      }
    });

    driversSnapshot.forEach((doc) => {
      const d = doc.data();
      if (!d.createdAt?.toDate) return;
      const key = addisDateKey(d.createdAt.toDate());
      if (byDay[key]) byDay[key].newDrivers += 1;
    });

    const timeSeries = dayKeys.map((key) => ({ day: dayLabel(key), ...byDay[key] }));

    res.json({ success: true, data: { summary: { totalRevenue }, timeSeries } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/surge', verifyToken, async (req, res) => {
  try {
    const [driversSnapshot, storesSnapshot, ordersSnapshot] = await Promise.all([
      db.collection('drivers').get(),
      db.collection('stores').get(),
      db.collection('orders').get(),
    ]);

    const onlineByCity = {};
    driversSnapshot.forEach((doc) => {
      const d = doc.data();
      if (d.status === 'ONLINE' && d.city) onlineByCity[d.city] = (onlineByCity[d.city] || 0) + 1;
    });

    const cityByStoreUserId = {};
    storesSnapshot.forEach((doc) => {
      const s = doc.data();
      if (s.userId) cityByStoreUserId[s.userId] = s.city;
    });

    const pendingByCity = {};
    ordersSnapshot.forEach((doc) => {
      const o = doc.data();
      if (!ACTIVE_ORDER_STATUSES.includes(o.status)) return;
      const city = cityByStoreUserId[o.storeId];
      if (city) pendingByCity[city] = (pendingByCity[city] || 0) + 1;
    });

    const surgeData = await Promise.all(SURGE_CITIES.map(async (city) => {
      const surge = await computeSurgeForCity(city);
      return {
        city,
        onlineDrivers: onlineByCity[city] || 0,
        pendingOrders: pendingByCity[city] || 0,
        ...surge,
      };
    }));

    res.json({ success: true, data: surgeData });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/admin/surge', verifyToken, async (req, res) => {
  try {
    const { city, multiplier } = req.body;
    const value = Number(multiplier);
    if (!city || !SURGE_CITIES.includes(city)) {
      return res.status(400).json({ success: false, message: 'Invalid city' });
    }
    if (isNaN(value) || value < 1.0 || value > 2.5) {
      return res.status(400).json({ success: false, message: 'Multiplier must be between 1.0 and 2.5' });
    }

    await db.collection('surgeOverrides').doc(city).set({
      multiplier: value,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: req.userId,
    });

    res.json({ success: true, message: `${city} surge set to ${value}x` });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/admin/driver-applications', verifyToken, async (req, res) => {
  try {
    const statusFilter = req.query.status || 'PENDING';

    const snapshot = await db.collection('driverApplications').get();
    let applications = [];
    snapshot.forEach(doc => applications.push({ id: doc.id, ...doc.data() }));

    if (statusFilter !== 'ALL') {
      applications = applications.filter((a) => a.status === statusFilter);
    }
    applications.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    res.json({ success: true, data: { applications } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/admin/driver-applications/:applicationId/approve', verifyToken, async (req, res) => {
  try {
    const appRef = db.collection('driverApplications').doc(req.params.applicationId);
    const appDoc = await appRef.get();
    if (!appDoc.exists) return res.status(404).json({ success: false, message: 'Application not found' });

    const appData = appDoc.data();
    if (appData.status !== 'PENDING') {
      return res.status(400).json({ success: false, message: `Application is already ${appData.status}` });
    }

    await appRef.update({ status: 'APPROVED', updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    await db.collection('drivers').doc(appData.userId).set({
      status: 'ACTIVE',
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    await createNotification(appData.userId, {
      type: 'DRIVER_STATUS',
      title: 'Application approved!',
      titleAm: 'ማመልከቻ ጸድቋል!',
      body: "You're all set — tap Spark Now to start receiving delivery offers.",
      bodyAm: 'ተዘጋጅተዋል — ትዕዛዞችን ለመቀበል Spark Now ይጫኑ።',
    }).catch((err) => console.error('Notification create failed:', err.message));

    res.json({ success: true, message: 'Driver application approved' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/admin/driver-applications/:applicationId/reject', verifyToken, async (req, res) => {
  try {
    const { reason } = req.body;
    const appRef = db.collection('driverApplications').doc(req.params.applicationId);
    const appDoc = await appRef.get();
    if (!appDoc.exists) return res.status(404).json({ success: false, message: 'Application not found' });

    const appData = appDoc.data();
    if (appData.status !== 'PENDING') {
      return res.status(400).json({ success: false, message: `Application is already ${appData.status}` });
    }

    await appRef.update({
      status: 'REJECTED',
      rejectionReason: reason || null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    await db.collection('drivers').doc(appData.userId).set({
      status: 'REJECTED',
      rejectionReason: reason || null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    await createNotification(appData.userId, {
      type: 'DRIVER_STATUS',
      title: 'Application not approved',
      titleAm: 'ማመልከቻ አልጸደቀም',
      body: reason || 'Contact support for more information.',
      bodyAm: reason || 'ለተጨማሪ መረጃ ድጋፍን ያናጋሩ።',
    }).catch((err) => console.error('Notification create failed:', err.message));

    res.json({ success: true, message: 'Driver application rejected' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

async function attachUserInfo(docs) {
  const userIds = [...new Set(docs.map((d) => d.id))];
  const userDocs = await Promise.all(userIds.map((id) => db.collection('users').doc(id).get()));
  const userById = Object.fromEntries(userDocs.map((d) => [d.id, d.exists ? d.data() : null]));
  return docs.map((d) => ({
    ...d,
    user: userById[d.id] ? { fullName: userById[d.id].fullName, phone: userById[d.id].phone } : null,
  }));
}

app.get('/admin/drivers', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('drivers').get();
    let drivers = [];
    snapshot.forEach(doc => drivers.push({ id: doc.id, ...doc.data() }));

    const statusFilter = req.query.status;
    if (statusFilter) drivers = drivers.filter((d) => d.status === statusFilter);
    drivers.sort((a, b) => (b.totalEarnings || 0) - (a.totalEarnings || 0));

    const total = drivers.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 15);
    const paged = await attachUserInfo(drivers.slice((page - 1) * limit, page * limit));

    res.json({ success: true, data: { drivers: paged, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

const DRIVER_ACTION_STATUS = { approve: 'OFFLINE', suspend: 'SUSPENDED' };

app.post('/admin/drivers/:driverId/action', verifyToken, async (req, res) => {
  try {
    const { action } = req.body;
    const newStatus = DRIVER_ACTION_STATUS[action];
    if (!newStatus) {
      return res.status(400).json({ success: false, message: 'action must be "approve" or "suspend"' });
    }

    await db.collection('drivers').doc(req.params.driverId).set({
      status: newStatus,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, data: { status: newStatus } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/admin/orders', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('orders').get();
    let orders = [];
    snapshot.forEach((doc) => orders.push({ id: doc.id, ...doc.data() }));

    const statusParam = req.query.status;
    const statuses = typeof statusParam === 'string' && statusParam
      ? statusParam.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    if (statuses.length > 0) orders = orders.filter((o) => statuses.includes(o.status));

    orders.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const total = orders.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 15);
    const paged = orders.slice((page - 1) * limit, page * limit);

    const withStoreAndDriver = await Promise.all(
      paged.map(async (o) => attachDriverInfo(await attachStoreName(o)))
    );

    res.json({ success: true, data: { orders: withStoreAndDriver, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/drivers/earnings', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('drivers').get();
    let drivers = [];
    snapshot.forEach((doc) => {
      const d = doc.data();
      drivers.push({
        id: doc.id,
        ...d,
        unpaidAmount: d.totalEarnings || 0,
        unpaidOrders: d.totalDeliveries || 0,
      });
    });

    const sortBy = req.query.sortBy === 'rating' ? 'rating' : 'totalEarnings';
    drivers.sort((a, b) => (b[sortBy] || 0) - (a[sortBy] || 0));

    const totalUnpaidEarnings = drivers.reduce((sum, d) => sum + (d.unpaidAmount || 0), 0);
    const total = drivers.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 30);
    const paged = await attachUserInfo(drivers.slice((page - 1) * limit, page * limit));

    res.json({ success: true, data: { drivers: paged, total, totalUnpaidEarnings } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/customers', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('customers').get();
    let customers = [];
    snapshot.forEach(doc => customers.push({ id: doc.id, ...doc.data() }));

    const isBlockedFilter = req.query.isBlocked;
    if (isBlockedFilter === 'true') customers = customers.filter((c) => c.isBlocked);
    else if (isBlockedFilter === 'false') customers = customers.filter((c) => !c.isBlocked);

    const total = customers.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 20);
    const paged = customers.slice((page - 1) * limit, page * limit);

    res.json({ success: true, data: { customers: paged, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/admin/customers/:customerId/block', verifyToken, async (req, res) => {
  try {
    const { reason } = req.body;

    await db.collection('customers').doc(req.params.customerId).set({
      isBlocked: true,
      blockedReason: reason,
      blockedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, message: 'Customer blocked' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/admin/customers/:customerId/unblock', verifyToken, async (req, res) => {
  try {
    await db.collection('customers').doc(req.params.customerId).set({
      isBlocked: false,
      blockedReason: null,
      unblockedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, message: 'Customer unblocked' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/admin/stores', verifyToken, async (req, res) => {
  try {
    const [storesSnapshot, ordersSnapshot] = await Promise.all([
      db.collection('stores').get(),
      db.collection('orders').get(),
    ]);

    const orderCountByStoreUserId = {};
    ordersSnapshot.forEach((doc) => {
      const storeId = doc.data().storeId;
      if (storeId) orderCountByStoreUserId[storeId] = (orderCountByStoreUserId[storeId] || 0) + 1;
    });

    let stores = [];
    storesSnapshot.forEach((doc) => {
      const s = doc.data();
      stores.push({ id: doc.id, ...s, _count: { orders: orderCountByStoreUserId[s.userId] || 0 } });
    });
    stores.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const total = stores.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 15);
    const paged = stores.slice((page - 1) * limit, page * limit);

    const userDocs = await Promise.all(paged.map((s) => db.collection('users').doc(s.userId).get()));
    const withUser = paged.map((s, i) => ({
      ...s,
      user: userDocs[i].exists ? { fullName: userDocs[i].data().fullName, phone: userDocs[i].data().phone, isActive: userDocs[i].data().isActive !== false } : null,
    }));

    res.json({ success: true, data: { stores: withUser, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/admin/stores/:storeId/status', verifyToken, async (req, res) => {
  try {
    const { action } = req.body;
    const storeRef = db.collection('stores').doc(req.params.storeId);
    const storeDoc = await storeRef.get();
    if (!storeDoc.exists) return res.status(404).json({ success: false, message: 'Store not found' });

    if (action === 'verify' || action === 'unverify') {
      await storeRef.set({ isVerified: action === 'verify' }, { merge: true });
    } else if (action === 'suspend' || action === 'unsuspend') {
      const storeUserId = storeDoc.data().userId;
      await db.collection('users').doc(storeUserId).set({ isActive: action === 'unsuspend' }, { merge: true });
    } else {
      return res.status(400).json({ success: false, message: 'Invalid action' });
    }

    res.json({ success: true, message: `Store ${action}ed` });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Wallet Withdrawals (admin review) ─────────────────────────────────────
// There's currently no in-app way for a driver to request a withdrawal, so this
// collection is empty until that flow exists elsewhere — but the admin review
// page itself works correctly against it rather than crashing.
app.get('/wallet/pending', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('withdrawals').get();
    let withdrawals = [];
    snapshot.forEach((doc) => withdrawals.push({ id: doc.id, ...doc.data() }));

    const statusFilter = req.query.status;
    if (statusFilter) withdrawals = withdrawals.filter((w) => w.status === statusFilter);
    withdrawals.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const driverIds = [...new Set(withdrawals.map((w) => w.driverId).filter(Boolean))];
    const [driverDocs, userDocs] = await Promise.all([
      Promise.all(driverIds.map((id) => db.collection('drivers').doc(id).get())),
      Promise.all(driverIds.map((id) => db.collection('users').doc(id).get())),
    ]);
    const driverById = Object.fromEntries(driverDocs.map((d, i) => [driverIds[i], {
      ...(d.exists ? d.data() : {}),
      user: userDocs[i].exists ? { fullName: userDocs[i].data().fullName, phone: userDocs[i].data().phone } : null,
    }]));

    const withWallet = withdrawals.map((w) => ({
      ...w,
      createdAt: w.createdAt?.toDate?.().toISOString() ?? null,
      wallet: { driver: driverById[w.driverId] || null },
    }));

    res.json({ success: true, data: { withdrawals: withWallet } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/wallet/:withdrawalId/process', verifyToken, async (req, res) => {
  try {
    const { status, txRef, failureReason } = req.body;
    if (!['COMPLETED', 'FAILED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'status must be COMPLETED or FAILED' });
    }

    const update = {
      status,
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      processedBy: req.userId,
    };
    if (txRef) update.reference = txRef;
    if (status === 'FAILED' && failureReason) update.failureReason = failureReason;

    await db.collection('withdrawals').doc(req.params.withdrawalId).set(update, { merge: true });
    res.json({ success: true, message: `Withdrawal marked ${status.toLowerCase()}` });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/admin/promo-codes', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('promoCodes').get();
    const allCodes = [];
    snapshot.forEach(doc => allCodes.push({ id: doc.id, ...doc.data() }));
    allCodes.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const total = allCodes.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 20);
    const codes = allCodes.slice((page - 1) * limit, page * limit);

    res.json({ success: true, data: { codes, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/admin/promo-codes', verifyToken, async (req, res) => {
  try {
    const {
      code, description, discountType, discountValue,
      maxUses, minOrderAmount, maxDiscount, validFrom, validTo,
    } = req.body;
    if (!code || !discountType || discountValue == null) {
      return res.status(400).json({ success: false, message: 'code, discountType, and discountValue are required' });
    }

    const docRef = await db.collection('promoCodes').add({
      code: String(code).toUpperCase(),
      description: description || null,
      discountType,
      discountValue: Number(discountValue),
      maxUses: maxUses != null ? Number(maxUses) : null,
      minOrderAmount: minOrderAmount != null ? Number(minOrderAmount) : 0,
      maxDiscount: maxDiscount != null ? Number(maxDiscount) : null,
      validFrom: validFrom || null,
      validTo: validTo || null,
      usedCount: 0,
      isActive: true,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Log action
    await db.collection('auditLogs').add({
      userId: req.userId,
      action: 'CREATE_PROMO_CODE',
      resource: 'PROMO_CODE',
      resourceId: docRef.id,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, data: { id: docRef.id } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/admin/promo-codes/:codeId/deactivate', verifyToken, async (req, res) => {
  try {
    await db.collection('promoCodes').doc(req.params.codeId).set({
      isActive: false,
      deactivatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    res.json({ success: true, message: 'Promo code deactivated' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── CSV Exports ────────────────────────────────────────────────────────────
// downloadCSV() on the frontend fetches these directly (not through the axios
// `api` instance) and expects a raw file body, not the {success, data} envelope
// every other endpoint uses.

function toCsv(rows, columns) {
  const escape = (val) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [columns.map((c) => escape(c.label)).join(',')];
  rows.forEach((row) => lines.push(columns.map((c) => escape(c.value(row))).join(',')));
  return lines.join('\r\n');
}

function sendCsv(res, filename, csv) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200).send(csv);
}

app.get('/admin/export/drivers.csv', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('drivers').get();
    let drivers = [];
    snapshot.forEach((doc) => drivers.push({ id: doc.id, ...doc.data() }));
    drivers = await attachUserInfo(drivers);
    drivers.sort((a, b) => (b.totalEarnings || 0) - (a.totalEarnings || 0));

    const csv = toCsv(drivers, [
      { label: 'Full Name', value: (d) => d.user?.fullName },
      { label: 'Phone', value: (d) => d.user?.phone },
      { label: 'City', value: (d) => d.city },
      { label: 'Vehicle Type', value: (d) => d.vehicleType },
      { label: 'Vehicle Plate', value: (d) => d.vehiclePlate },
      { label: 'License Number', value: (d) => d.licenseNumber },
      { label: 'License Expiry', value: (d) => d.licenseExpiry },
      { label: 'Status', value: (d) => d.status },
      { label: 'Rating', value: (d) => d.rating ?? 0 },
      { label: 'Total Deliveries', value: (d) => d.totalDeliveries ?? 0 },
      { label: 'Total Earnings (ETB)', value: (d) => d.totalEarnings ?? 0 },
    ]);
    sendCsv(res, `drivers_${Date.now()}.csv`, csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/export/orders.csv', verifyToken, async (req, res) => {
  try {
    const [ordersSnapshot, storesSnapshot] = await Promise.all([
      db.collection('orders').get(),
      db.collection('stores').get(),
    ]);

    const storeNameByUserId = {};
    storesSnapshot.forEach((doc) => { storeNameByUserId[doc.data().userId] = doc.data().storeName; });

    let orders = [];
    ordersSnapshot.forEach((doc) => orders.push({ id: doc.id, ...doc.data() }));
    orders.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const driverIds = [...new Set(orders.map((o) => o.driverId).filter(Boolean))];
    const driverUserDocs = await Promise.all(driverIds.map((id) => db.collection('users').doc(id).get()));
    const driverNameById = Object.fromEntries(driverUserDocs.map((d, i) => [driverIds[i], d.exists ? d.data().fullName : null]));

    const csv = toCsv(orders, [
      { label: 'Order #', value: (o) => o.orderNumber },
      { label: 'Store', value: (o) => storeNameByUserId[o.storeId] },
      { label: 'Driver', value: (o) => driverNameById[o.driverId] },
      { label: 'Delivery Address', value: (o) => o.deliveryAddress },
      { label: 'Recipient', value: (o) => o.recipientName },
      { label: 'Recipient Phone', value: (o) => o.recipientPhone },
      { label: 'Distance (km)', value: (o) => o.distanceKm ?? '' },
      { label: 'Total (ETB)', value: (o) => o.totalAmount ?? 0 },
      { label: 'Platform Fee (ETB)', value: (o) => o.platformFee ?? 0 },
      { label: 'Driver Fee (ETB)', value: (o) => o.driverFee ?? 0 },
      { label: 'Status', value: (o) => o.status },
      { label: 'Created At', value: (o) => o.createdAt?.toDate?.().toISOString() ?? '' },
    ]);
    sendCsv(res, `orders_${Date.now()}.csv`, csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/export/stores.csv', verifyToken, async (req, res) => {
  try {
    const [storesSnapshot, ordersSnapshot] = await Promise.all([
      db.collection('stores').get(),
      db.collection('orders').get(),
    ]);

    const orderCountByStoreUserId = {};
    ordersSnapshot.forEach((doc) => {
      const storeId = doc.data().storeId;
      if (storeId) orderCountByStoreUserId[storeId] = (orderCountByStoreUserId[storeId] || 0) + 1;
    });

    let stores = [];
    storesSnapshot.forEach((doc) => stores.push({ id: doc.id, ...doc.data() }));
    stores.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const ownerIds = [...new Set(stores.map((s) => s.userId).filter(Boolean))];
    const ownerDocs = await Promise.all(ownerIds.map((id) => db.collection('users').doc(id).get()));
    const ownerById = Object.fromEntries(ownerDocs.map((d, i) => [ownerIds[i], d.exists ? d.data() : null]));

    const csv = toCsv(stores, [
      { label: 'Store Name', value: (s) => s.storeName },
      { label: 'Store Type', value: (s) => s.storeType },
      { label: 'Owner Name', value: (s) => ownerById[s.userId]?.fullName },
      { label: 'Owner Phone', value: (s) => ownerById[s.userId]?.phone },
      { label: 'City', value: (s) => s.city },
      { label: 'Address', value: (s) => s.address },
      { label: 'Total Orders', value: (s) => orderCountByStoreUserId[s.userId] || 0 },
      { label: 'Verified', value: (s) => s.isVerified ? 'Yes' : 'No' },
      { label: 'Joined', value: (s) => s.createdAt?.toDate?.().toISOString() ?? '' },
    ]);
    sendCsv(res, `stores_${Date.now()}.csv`, csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/export/withdrawals.csv', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('withdrawals').get();
    let withdrawals = [];
    snapshot.forEach((doc) => withdrawals.push({ id: doc.id, ...doc.data() }));
    withdrawals.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const driverIds = [...new Set(withdrawals.map((w) => w.driverId).filter(Boolean))];
    const driverUserDocs = await Promise.all(driverIds.map((id) => db.collection('users').doc(id).get()));
    const driverById = Object.fromEntries(driverUserDocs.map((d, i) => [driverIds[i], d.exists ? d.data() : null]));

    const csv = toCsv(withdrawals, [
      { label: 'Driver', value: (w) => driverById[w.driverId]?.fullName },
      { label: 'Phone', value: (w) => driverById[w.driverId]?.phone },
      { label: 'Amount (ETB)', value: (w) => w.amount ?? 0 },
      { label: 'Method', value: (w) => w.method },
      { label: 'Account Number', value: (w) => w.accountNumber },
      { label: 'Account Name', value: (w) => w.accountName },
      { label: 'Status', value: (w) => w.status },
      { label: 'Reference', value: (w) => w.reference ?? '' },
      { label: 'Requested At', value: (w) => w.createdAt?.toDate?.().toISOString() ?? '' },
    ]);
    sendCsv(res, `withdrawals_${Date.now()}.csv`, csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/admin/audit-logs', verifyToken, async (req, res) => {
  try {
    const snapshot = await db.collection('auditLogs').get();
    let logs = [];
    snapshot.forEach(doc => logs.push({ id: doc.id, ...doc.data() }));

    if (req.query.action) logs = logs.filter((l) => l.action === req.query.action);
    if (req.query.resource) logs = logs.filter((l) => l.resource === req.query.resource);
    logs.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const total = logs.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 50);
    const paged = logs.slice((page - 1) * limit, page * limit);

    res.json({ success: true, data: { logs: paged, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

const FRAUD_SUBJECT_COLLECTION = { DRIVER: 'drivers', STORE: 'stores', CUSTOMER: 'customers' };

async function attachFraudSubject(flag) {
  const collectionName = FRAUD_SUBJECT_COLLECTION[flag.subjectType];
  if (!collectionName || !flag.subjectId) return flag;

  if (flag.subjectType === 'DRIVER') {
    const [driverDoc, userDoc] = await Promise.all([
      db.collection('drivers').doc(flag.subjectId).get(),
      db.collection('users').doc(flag.subjectId).get(),
    ]);
    if (!driverDoc.exists) return flag;
    return { ...flag, driver: { ...driverDoc.data(), user: userDoc.exists ? { fullName: userDoc.data().fullName, phone: userDoc.data().phone } : null } };
  }
  if (flag.subjectType === 'STORE') {
    const storeDoc = await db.collection('stores').doc(flag.subjectId).get();
    return storeDoc.exists ? { ...flag, store: { id: storeDoc.id, ...storeDoc.data() } } : flag;
  }
  if (flag.subjectType === 'CUSTOMER') {
    const customerDoc = await db.collection('customers').doc(flag.subjectId).get();
    return customerDoc.exists ? { ...flag, customer: { id: customerDoc.id, ...customerDoc.data() } } : flag;
  }
  return flag;
}

app.get('/admin/fraud-flags', verifyToken, async (req, res) => {
  try {
    const { status } = req.query;

    // Equality filter + orderBy on a different field needs a composite index in Firestore —
    // filter/sort/limit in memory instead so no manual index setup is required.
    const snapshot = await db.collection('fraudFlags').get();

    let flags = [];
    snapshot.forEach(doc => flags.push({ id: doc.id, ...doc.data() }));

    if (status) flags = flags.filter((f) => f.status === status);
    flags.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

    const total = flags.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, parseInt(req.query.limit, 10) || 20);
    const paged = await Promise.all(flags.slice((page - 1) * limit, page * limit).map(attachFraudSubject));

    res.json({ success: true, data: { flags: paged, total } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// subjectPhone lets an admin report someone by the phone number they actually
// know, rather than needing to already have the internal Firestore doc ID.
app.post('/admin/fraud-flags', verifyToken, async (req, res) => {
  try {
    const { flagType, severity, description, subjectType, subjectPhone, subjectId: rawSubjectId } = req.body;
    if (!flagType || !severity || !subjectType || !FRAUD_SUBJECT_COLLECTION[subjectType]) {
      return res.status(400).json({ success: false, message: 'flagType, severity, and a valid subjectType are required' });
    }

    let subjectId = rawSubjectId || null;
    if (!subjectId && subjectPhone) {
      if (subjectType === 'CUSTOMER') {
        const orderSnap = await db.collection('orders').where('recipientPhone', '==', subjectPhone).limit(1).get();
        if (orderSnap.empty) return res.status(404).json({ success: false, message: 'No customer found with that phone number' });
        subjectId = orderSnap.docs[0].data().recipientPhone;
        await db.collection('customers').doc(subjectId).set({
          name: orderSnap.docs[0].data().recipientName || 'Customer',
          phone: subjectId,
        }, { merge: true });
      } else {
        const userSnap = await db.collection('users').where('phone', '==', subjectPhone).limit(1).get();
        if (userSnap.empty) return res.status(404).json({ success: false, message: 'No account found with that phone number' });
        subjectId = userSnap.docs[0].id;
      }
    }
    if (!subjectId) {
      return res.status(400).json({ success: false, message: 'subjectPhone or subjectId is required' });
    }

    const docRef = await db.collection('fraudFlags').add({
      flagType,
      severity,
      description: description || null,
      subjectType,
      subjectId,
      reportedBy: req.userId,
      status: 'OPEN',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    await db.collection('auditLogs').add({
      userId: req.userId,
      action: 'REPORT_FRAUD',
      resource: 'FRAUD_FLAG',
      resourceId: docRef.id,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, data: { id: docRef.id } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.patch('/admin/fraud-flags/:flagId/resolve', verifyToken, async (req, res) => {
  try {
    const { status, resolution } = req.body;

    await db.collection('fraudFlags').doc(req.params.flagId).update({
      status,
      resolution,
      resolvedBy: req.userId,
      resolvedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Log action
    await db.collection('auditLogs').add({
      userId: req.userId,
      action: 'RESOLVE_FRAUD_FLAG',
      resource: 'FRAUD_FLAG',
      resourceId: req.params.flagId,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, message: 'Fraud flag resolved' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/admin/financial-reports', verifyToken, async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query.period, 10) || 30));
    const cutoffMs = Date.now() - days * 24 * 3600 * 1000;

    const snapshot = await db.collection('orders').get();
    const orders = [];
    snapshot.forEach((doc) => {
      const o = doc.data();
      const ms = o.createdAt?.toMillis?.();
      if (ms == null || ms >= cutoffMs) orders.push(o);
    });

    const totalRevenue = orders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
    const delivered = orders.filter((o) => o.status === 'DELIVERED');
    const driverPayouts = delivered.reduce((sum, o) => sum + (o.driverFee || 0), 0);
    const platformFees = totalRevenue - driverPayouts;
    const conversionRate = orders.length > 0 ? Math.round((delivered.length / orders.length) * 1000) / 10 : 0;

    res.json({
      success: true,
      data: {
        period: `Last ${days} days`,
        metrics: {
          totalRevenue,
          platformFees,
          profit: platformFees,
          driverPayouts,
          conversionRate,
          totalOrders: orders.length,
          deliveredOrders: delivered.length,
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/admin/push-notifications', verifyToken, async (req, res) => {
  try {
    const { title, body, titleAm, bodyAm } = req.body;
    if (!title || !body) {
      return res.status(400).json({ success: false, message: 'title and body are required' });
    }

    const snapshot = await db.collection('drivers').get();
    const targets = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      if (data.pushToken) targets.push({ uid: doc.id, pushToken: data.pushToken });
    });

    // Create the in-app notification for every driver regardless of push token,
    // so it still shows in their Notifications tab even without a device push.
    const allDrivers = [];
    snapshot.forEach(doc => allDrivers.push(doc.id));
    await Promise.all(allDrivers.map((uid) =>
      createNotification(uid, { type: 'SYSTEM', title, titleAm, body, bodyAm })
        .catch((err) => console.error('Notification create failed:', err.message))
    ));

    // Batch to Expo's push API in chunks of 100 messages per request.
    let sent = 0;
    for (let i = 0; i < targets.length; i += 100) {
      const chunk = targets.slice(i, i + 100).map((t) => ({ to: t.pushToken, title, body, sound: 'default' }));
      try {
        await axios.post('https://exp.host/--/api/v2/push/send', chunk, {
          headers: { 'Content-Type': 'application/json' },
        });
        sent += chunk.length;
      } catch (err) {
        console.error('Expo push send failed:', err.message);
      }
    }

    await db.collection('auditLogs').add({
      userId: req.userId,
      action: 'SEND_PUSH_NOTIFICATION',
      resource: 'NOTIFICATION',
      resourceId: null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({
      success: true,
      message: `Notification created for ${allDrivers.length} drivers, push sent to ${sent} device(s)`,
      data: { notifiedCount: allDrivers.length, pushSentCount: sent },
    });
  } catch (err) {
    console.error('Push notification error:', err.message);
    res.status(400).json({ success: false, message: err.message });
  }
});

app.get('/admin/settings/commission', verifyToken, async (req, res) => {
  try {
    const doc = await db.collection('commissionSettings').doc('default').get();

    const data = doc.exists ? doc.data() : {
      platformCommissionPercent: 15,
      driverCommissionPercent: 85,
      minimumOrderValue: 0,
      surgeCommissionBonus: 0.05,
    };

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/admin/settings/commission', verifyToken, async (req, res) => {
  try {
    const { platformCommissionPercent, driverCommissionPercent, minimumOrderValue, surgeCommissionBonus } = req.body;

    if (platformCommissionPercent + driverCommissionPercent !== 100) {
      return res.status(400).json({ success: false, message: 'Commission must equal 100%' });
    }

    await db.collection('commissionSettings').doc('default').set({
      platformCommissionPercent,
      driverCommissionPercent,
      minimumOrderValue,
      surgeCommissionBonus,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Log action
    await db.collection('auditLogs').add({
      userId: req.userId,
      action: 'UPDATE_COMMISSION',
      resource: 'SETTINGS',
      resourceId: 'commission',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    res.json({ success: true, message: 'Commission settings updated' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// ─── Health Check ───────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  console.log('Health check endpoint called');
  res.json({
    status: 'ok',
    app: 'ET SPARK API (Firebase)',
    version: '1.0.1',
    timestamp: new Date().toISOString(),
    deployed: true,
  });
});

app.get('/test', (req, res) => {
  console.log('Test endpoint called');
  res.json({ message: 'API is working!' });
});

// ─── Export Functions ───────────────────────────────────────────────────────

// No Secret Manager secrets are needed: admin sign-in uses Firebase Auth.
exports.api = functions
  .region('europe-west1')
  .https.onRequest(app);

// ─── Scheduled jobs (marketplace) ───────────────────────────────────────────
// Both run on Cloud Scheduler, so they need the project's billing account to be active.

// Sends a driver to food that will be ready within FOOD_DRIVE_LEAD_MINUTES.
exports.releaseFoodOrders = functions
  .region('europe-west1')
  .pubsub.schedule('every 1 minutes')
  .onRun(async () => {
    const now = Date.now();
    const snap = await db.collection('orders').where('status', '==', 'PREPARING').get();

    const batch = db.batch();
    let released = 0;
    snap.forEach((doc) => {
      const readyAt = doc.data().readyAt?.toMillis?.();
      if (!readyAt || readyAt - FOOD_DRIVE_LEAD_MINUTES * 60 * 1000 > now) return;
      batch.update(doc.ref, {
        status: 'SEARCHING_DRIVER',
        dispatchedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      released++;
    });

    if (released > 0) await batch.commit();
    console.log(`releaseFoodOrders: released ${released} order(s)`);
    return null;
  });

// Weekly: groups delivered marketplace orders that haven't been paid out yet,
// one payout record per store, then marks those orders as included.
exports.createWeeklyStorePayouts = functions
  .region('europe-west1')
  .pubsub.schedule('every monday 06:00')
  .timeZone('Africa/Addis_Ababa')
  .onRun(async () => {
    const snap = await db.collection('orders').where('payoutStatus', '==', 'UNPAID').get();

    const byStore = new Map();
    snap.forEach((doc) => {
      const o = doc.data();
      if (o.status !== 'DELIVERED' || !o.storeDocId) return;
      const entry = byStore.get(o.storeId) || {
        storeId: o.storeId,
        storeDocId: o.storeDocId,
        orderIds: [],
        grossSales: 0,
        commission: 0,
        netPayout: 0,
      };
      entry.orderIds.push(doc.id);
      entry.grossSales = roundMoney(entry.grossSales + o.subtotal);
      entry.commission = roundMoney(entry.commission + o.storeCommission);
      entry.netPayout = roundMoney(entry.netPayout + o.storePayout);
      byStore.set(o.storeId, entry);
    });

    for (const entry of byStore.values()) {
      const payoutRef = db.collection('storePayouts').doc();
      await payoutRef.set({
        ...entry,
        status: 'PENDING',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      // Firestore batches hold at most 500 writes.
      for (let i = 0; i < entry.orderIds.length; i += 400) {
        const batch = db.batch();
        entry.orderIds.slice(i, i + 400).forEach((id) => {
          batch.update(db.collection('orders').doc(id), { payoutStatus: 'INCLUDED', payoutId: payoutRef.id });
        });
        await batch.commit();
      }
    }
    console.log(`createWeeklyStorePayouts: created ${byStore.size} payout(s)`);
    return null;
  });
