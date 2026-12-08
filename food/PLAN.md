# Food ordering app — plan

## Decisions
- **Name (working):** Gursha. Placeholder — check App Store and Play Store name availability before the first build. Easy to rename later.
- **Location:** `food/` folder inside this repo. Shares the Firebase project (`abay-clone-project-36721`) and the Cloud Functions backend with ET Spark. The courier app (`mobile/`) and web panel (`web/`) are not changed by this work.
- **Payment at launch:** every method appears in checkout. Cash on delivery works. The others show "Coming Soon" and are disabled until their provider accounts exist.
- **Platforms:** a React web app for customers and a web panel for restaurants, plus a native customer app (Expo, iOS and Android).

## Milestones
1. **Foundation** — `food/` project structure, shared Firebase config, data model, backend routes for restaurants, menus, carts and orders.
2. **Restaurant panel (web)** — sign up, menu management, opening hours, incoming orders, accept/decline, set prep time.
3. **Customer app (web + native)** — browse restaurants, menu, cart, checkout with all payment options (cash live, others "Coming Soon"), order tracking.
4. **Dispatch timing** — assign a driver so pickup happens when the food is ready (prep time + drive time). Reuses the existing driver app.
5. **Pilot** — one city, a few restaurants, then expand.

## Data model (draft)
- `restaurants/{id}` — name, address, location, opening hours, prep-time default, ownerUid, status
- `restaurants/{id}/menuItems/{id}` — name, description, price (ETB), category, available, photo URL
- `carts/{customerUid}` — restaurantId, items[], updatedAt
- `foodOrders/{id}` — customerUid, restaurantId, items[], subtotal, deliveryFee, total, paymentMethod, paymentStatus, status, prepMinutes, readyAt, driverId, deliveryAddress, timestamps

## Blocker
Cloud Functions deploys are blocked until billing on `abay-clone-project-36721` is active. Both products depend on it.
