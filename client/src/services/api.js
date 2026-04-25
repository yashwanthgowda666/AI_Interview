// Axios instance that auto-attaches the JWT token to every request.

import axios from 'axios';

const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  // 60s timeout to allow Gemini AI and Murf TTS generation to complete synchronously
  timeout: 60000,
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
