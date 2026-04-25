import API from './api.js';

const uploadResume = async (file) => {
  const formData = new FormData();
  formData.append('resume', file);

  const response = await API.post('/resume/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data.data;
};

const getResume = async () => {
  const response = await API.get('/resume');
  return response.data.data;
};

const startInterview = async (role, resumeText, totalQuestions, difficulty) => {
  const response = await API.post('/interview/start', { role, resumeText, totalQuestions, difficulty });
  return response.data.data;
};

const submitTextAnswer = async (interviewId, answer, requestId, expectedCurrentQuestion) => {
  const response = await API.post(`/interview/${interviewId}/answer`, {
    answer,
    requestId,
    expectedCurrentQuestion,
  });
  return response.data.data;
};

const transcribeAudio = async (audioBlob) => {
  const formData = new FormData();
  formData.append('audio', audioBlob, 'answer.webm');

  const response = await API.post('/interview/transcribe', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data.data;
};

const submitCode = async (interviewId, code, language, requestId, expectedCurrentQuestion) => {
  const response = await API.post(`/interview/${interviewId}/code`, {
    code,
    language,
    requestId,
    expectedCurrentQuestion,
  });
  return response.data.data;
};

const endInterview = async (interviewId) => {
  const response = await API.post(`/interview/${interviewId}/end`);
  return response.data.data;
};

const getInterview = async (interviewId) => {
  const response = await API.get(`/interview/${interviewId}`);
  return response.data.data;
};

export {
  uploadResume,
  getResume,
  startInterview,
  submitTextAnswer,
  transcribeAudio,
  submitCode,
  endInterview,
  getInterview,
};
