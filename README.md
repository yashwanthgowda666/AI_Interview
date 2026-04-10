# 🚀 AI Mock Interview Platform

An end-to-end **AI-powered mock interview system** that simulates real technical interviews using voice, text, and code evaluation.

---

## 🧠 Overview

This project allows users to:

* Practice **technical interviews with AI**
* Answer using **voice, text, or code**
* Receive **real-time feedback**
* Get **final evaluation with scoring**

It integrates multiple AI services to create a **real interview-like experience**.

---

## 🏗️ Architecture

```
Frontend (React)
    ↓
Backend (Node.js / Express)
    ↓
AI Services
    ├── Gemini (Q&A + Feedback)
    ├── AssemblyAI (Speech → Text)
    └── Murf AI (Text → Speech)
    ↓
Database (MongoDB)
```

---

## ⚙️ Tech Stack

### Frontend

* React.js
* Axios
* Web Speech API (SpeechRecognition)
* MediaRecorder API

### Backend

* Node.js
* Express.js
* MongoDB (Mongoose)

### AI & External Services

* Google Gemini API → Question generation & evaluation
* AssemblyAI → Speech-to-text
* Murf AI → Text-to-speech

---

## ✨ Features

### 🎯 Interview Flow

* AI-generated personalized questions
* Multi-step interview setup
* Real-time conversation flow

### 🎤 Voice Features

* Voice recording (MediaRecorder)
* Real-time speech recognition
* Auto-submit on silence detection

### 💻 Code Evaluation

* Submit code during interview
* AI-based evaluation & feedback

### 🔊 Audio Experience

* AI interviewer voice responses
* Streaming audio support

### 📊 Feedback System

* Full interview analysis
* Overall score generation
* Structured feedback

### 📚 History

* Paginated interview history
* View past interviews
* Delete / clear history

---

## 🔁 System Flow

```
User starts interview
→ AI generates questions
→ AI speaks question (Murf)

User answers (text / voice / code)
→ Voice → AssemblyAI → text
→ Sent to Gemini

Gemini:
→ Evaluates answer
→ Generates next question

Loop continues...

End:
→ Gemini generates feedback
→ Stored in DB
→ Displayed to user
```

---

## 📁 Project Structure

```
client/
  ├── components/
  ├── pages/
  ├── services/

server/
  ├── config/
  ├── controllers/
  ├── services/
  ├── models/
  ├── routes/
  ├── middleware/
  ├── utils/
```

---

## 🔐 Environment Variables

Create `.env` in server:

```
MONGODB_URI=your_mongodb_uri
GEMINI_API_KEY=your_gemini_key
ASSEMBLYAI_API_KEY=your_assemblyai_key
MURF_API_KEY=your_murf_key
JWT_SECRET=your_secret
```

---

## 🚀 Setup Instructions

### 1. Clone Repo

```
git clone <your-repo-url>
cd AI_Interview
```

---

### 2. Install Dependencies

#### Backend

```
cd server
npm install
```

#### Frontend

```
cd client
npm install
```

---

### 3. Run Project

#### Start Backend

```
node server.js
```

#### Start Frontend

```
npm run dev
```

---

## ⚠️ Challenges Faced

* Handling **Gemini API rate limits (503 errors)**
* Managing **audio streaming & base64 conversion**
* Implementing **real-time voice interaction**
* Synchronizing **state machine (AI speaking/listening)**
* Handling **browser compatibility for speech APIs**

---

## 🔧 Improvements (Future Scope)

* Add retry + circuit breaker for AI APIs
* Replace skip pagination with cursor-based pagination
* Add streaming transcription (real-time STT)
* Improve UI with waveform visualization
* Add multi-language support

---

## 🧠 Key Learnings

* Designing **AI-integrated systems**
* Handling **external API failures**
* Building **real-time interactive apps**
* Managing **state-driven UI (finite state machine)**
* Optimizing backend with **service abstraction layers**

---

## 📌 Interview Highlights

* Multi-modal system (Text + Voice + Code)
* Clean architecture (Controller → Service → AI)
* Real-time streaming implementation
* AI-based evaluation pipeline

---

## 👨‍💻 Author

**Yashwanth Gowda**

---

## ⭐ If you found this useful

Give it a ⭐ on GitHub!
