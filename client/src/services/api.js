// ============================================
// api.js - Axios Instance with Auth Interceptor
// ============================================
// Creates a reusable Axios instance that auto-attaches
// the JWT token to every request.
// Reference: axios.create(), interceptors - reference-javascript.md
// ============================================

import axios from 'axios';

const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
  // Before this, a backend request could stay pending forever, which meant
  // frontend loading screens never reached catch/finally and kept spinning.
  // This timeout forces Axios to reject slow/stuck requests so the UI can stop loading.
  // If we remove this, one hung API call can block the whole interview flow indefinitely.
  timeout: 20000,
});

// Attach JWT token to every request
API.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default API;
