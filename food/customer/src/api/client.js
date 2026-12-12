import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import { API_BASE_URL } from '../config';

let unauthorizedHandler = null;

// AuthContext registers this so an expired session signs the customer out.
export const setUnauthorizedHandler = (fn) => {
  unauthorizedHandler = fn;
};

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync('accessToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401 && unauthorizedHandler) unauthorizedHandler();
    return Promise.reject(error);
  }
);

export const errorMessage = (err) =>
  err.response?.data?.message || err.message || 'Something went wrong. Check your connection and try again.';
