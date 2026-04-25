import mongoose from 'mongoose';

const interviewSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    difficulty: {
      type: String,
      default: 'medium',
    },
    role: {
      type: String,
      required: true,
    },
    resumeText: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['in_progress', 'completed'],
      default: 'in_progress',
    },
    totalQuestions: {
      type: Number,
      default: 5,
    },
    currentQuestion: {
      type: Number,
      default: 0,
    },
    questions: {
      type: Array,
      default: [],
    },
    messages: {
      type: Array,
      default: [],
    },
    codeSubmissions: {
      type: Array,
      default: [],
    },
    answerEvaluations: {
      type: Array,
      default: [],
    },
    lastAudio: {
      type: String,
      default: '',
    },
    lastSpokenText: {
      type: String,
      default: '',
    },
    feedback: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    overallScore: {
      type: Number,
      default: null,
    },
    lastProcessedRequestId: {
      type: String,
      default: null,
    },
    lastProcessedResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

const Interview = mongoose.model('Interview', interviewSchema);

export default Interview;
