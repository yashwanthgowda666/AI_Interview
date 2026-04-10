import Interview from '../models/Interview.model.js';
import { askGemini } from './gemini.service.js';
import { generateAudio } from './murf.service.js';
import { parseGeminiJSON } from '../utils/prompts.utils.js';
import {
  GENERATE_QUESTIONS_PROMPT,
  INTERVIEW_GREETING_PROMPT,
  FOLLOW_UP_PROMPT,
  FEEDBACK_PROMPT,
  EVALUATE_CODE_PROMPT,
  buildConversationHistory,
} from '../constants/prompts.js';

const FALLBACK_TRANSITION =
  // Earlier, if the short AI follow-up failed, the server threw before moving
  // to the next saved question. This fallback keeps interview progression alive
  // even when Gemini is unavailable.
  "Thank you for your answer. Let's move on to the next question.";

const buildFallbackQuestions = (role) => {
  // The first fallback version was too generic, so frontend and backend
  // interviews felt almost identical. We now branch by role to keep fallback
  // mode useful when Gemini cannot generate custom questions.
  const normalizedRole = role.toLowerCase();

  if (normalizedRole.includes('frontend')) {
    return [
      {
        text: 'Tell me about a frontend feature you built that improved the user experience.',
        type: 'behavioral',
        isCodeQuestion: false,
      },
      {
        text: 'How do you manage state in a React application as it grows in complexity?',
        type: 'technical',
        isCodeQuestion: false,
      },
      {
        text: 'What steps do you take to improve rendering performance in a dashboard or data-heavy page?',
        type: 'technical',
        isCodeQuestion: false,
      },
      {
        text: 'Write a function that groups a list of products by category.',
        type: 'technical',
        isCodeQuestion: true,
        codeType: 'write',
        codeLanguage: 'javascript',
      },
    ];
  }

  if (normalizedRole.includes('backend')) {
    return [
      {
        text: 'Tell me about a backend service or API you built and the tradeoffs you made.',
        type: 'behavioral',
        isCodeQuestion: false,
      },
      {
        text: 'How would you design an authenticated API that needs validation, logging, and rate limiting?',
        type: 'technical',
        isCodeQuestion: false,
      },
      {
        text: 'If one database-backed endpoint becomes slow in production, what would you investigate first?',
        type: 'technical',
        isCodeQuestion: false,
      },
      {
        text: 'Write a function that removes duplicate request IDs from a list of API logs.',
        type: 'technical',
        isCodeQuestion: true,
        codeType: 'write',
        codeLanguage: 'javascript',
      },
    ];
  }

  return [
    {
      text: `What interests you most about this ${role} role?`,
      type: 'behavioral',
      isCodeQuestion: false,
    },
    {
      text: `Tell me about a recent project where you used skills relevant to ${role}.`,
      type: 'behavioral',
      isCodeQuestion: false,
    },
    {
      text: `What technical concepts do you think are most important for a strong ${role}?`,
      type: 'technical',
      isCodeQuestion: false,
    },
    {
      text: 'Write a function that removes duplicate values from an array.',
      type: 'technical',
      isCodeQuestion: true,
      codeType: 'write',
      codeLanguage: 'javascript',
    },
  ];
};

const buildFallbackGreeting = (role, candidateName) =>
  // Greeting generation used to depend completely on Gemini. When quota ran out,
  // interview creation failed before the first question even appeared.
  // This fallback keeps the setup flow successful by returning a safe opener.
  `Hi ${candidateName}, I'm Natalie, and I'll be your interviewer today for the ${role} position. Take your time and feel comfortable. Let's start with the basics - tell me about yourself.`;

const buildFallbackCodeEvaluation = () => ({
  // Before this existed, a failed code-evaluation request meant no evaluation
  // object at all. The UI expects a score/feedback shape, so we provide a safe
  // fallback with the same structure.
  isCorrect: false,
  score: 70,
  feedback:
    'Your submission was received, but the AI evaluator is temporarily unavailable so this is a fallback review.',
  suggestions:
    'Explain your approach clearly and verify your solution with a couple of test cases.',
});

const buildFallbackFeedback = (interview) => {
  // The old fallback feedback always returned ~75, even when the candidate
  // barely answered anything. That made the report feel fake and misleading.
  const answeredCount = interview.messages.filter(
    (message) => message.role === 'candidate'
  ).length;
  const totalQuestions = Math.max(interview.totalQuestions || 1, 1);
  // We now estimate a fairer fallback score from interview completion.
  // More answered questions -> higher score. Fewer answers -> lower score.
  // If this logic is removed, skipped interviews can still look overly strong.
  const completionRatio = Math.min(answeredCount / totalQuestions, 1);
  const overallScore = Math.max(20, Math.round(completionRatio * 100));

  return ({
  // This flag is important because it tells the app this report is temporary.
  // Without it, the backend would cache fallback feedback and never retry
  // for a real AI report later.
  isFallback: true,
  overallScore,
  categoryScores: {
    communicationSkills: {
      score: Math.max(20, Math.round(overallScore * 0.95)),
      comment: 'This fallback score is based on how much of the interview was completed while the detailed AI reviewer was unavailable.',
    },
    technicalKnowledge: {
      score: Math.max(20, Math.round(overallScore * 0.9)),
      comment: 'A detailed AI review was unavailable, so this score is estimated from interview completion rather than deep answer analysis.',
    },
    problemSolving: {
      score: Math.max(20, Math.round(overallScore * 0.9)),
      comment: 'The fallback evaluator lowers scores when fewer questions are answered or completed.',
    },
    codeQuality: {
      score: Math.max(
        20,
        Math.round(
          interview.codeSubmissions.length > 0 ? overallScore * 0.95 : overallScore * 0.75
        )
      ),
      comment: interview.codeSubmissions.length > 0
        ? 'A code submission was received, but detailed AI grading was unavailable.'
        : 'No code submission was available for detailed AI analysis.',
    },
    confidence: {
      score: Math.max(20, Math.round(overallScore * 0.9)),
      comment: 'This fallback report estimates confidence from interview completion while AI scoring is unavailable.',
    },
  },
  strengths: [
    'Your interview data and submissions were saved successfully.',
    answeredCount > 0
      ? 'You completed part of the interview despite temporary AI service issues.'
      : 'You can retry the interview later for a richer AI-generated evaluation.',
  ],
  areasOfImprovement: [
    'Retry later for a richer AI-generated review once quota is available.',
    answeredCount < totalQuestions
      ? 'Complete more questions to earn a stronger score in fallback mode.'
      : 'Add more specific examples and test-case explanations in your answers.',
  ],
  finalAssessment:
    'This is a fallback report generated because the AI evaluator was unavailable. The score is based partly on interview completion and saved submissions, and you can retry later for a more detailed AI assessment.',
});
};

export const startInterview = async (userId, role, resumeText, candidateName, totalQuestions = 5) => {
  const questionsPrompt = GENERATE_QUESTIONS_PROMPT(role, resumeText, totalQuestions);
  let aiQuestions = buildFallbackQuestions(role).slice(0, Math.max(totalQuestions - 1, 1));
  try {
    const questionsResponse = await askGemini(questionsPrompt);
    aiQuestions = parseGeminiJSON(questionsResponse);
  } catch (questionError) {
    // Start interview flow:
    // frontend clicks Start -> backend asks Gemini for questions
    // -> if Gemini fails, we keep the request successful by using fallback questions.
    // Without this catch, the setup page would stop with an error every time
    // quota was exhausted.
    console.error('Question generation failed, using fallback questions:', questionError.message);
  }

  const introQuestion = {
    text: 'Tell me about yourself — your background, what you\'re currently working on, and what excites you about this role.',
    type: 'behavioral',
    isCodeQuestion: false,
  };
  const questions = [introQuestion, ...aiQuestions];

  const interview = await Interview.create({
    userId,
    role,
    resumeText,
    totalQuestions: questions.length,
    currentQuestion: 1,
    questions,
    status: 'in_progress',
  });

  const greetingPrompt = INTERVIEW_GREETING_PROMPT(role, candidateName);
  let greeting = buildFallbackGreeting(role, candidateName);
  try {
    greeting = await askGemini(greetingPrompt);
  } catch (greetingError) {
    // The greeting is nice to have, but it should not block interview creation.
    // If Gemini fails here, we still return a valid interview and let the user continue.
    console.error('Greeting generation failed, using fallback greeting:', greetingError.message);
  }

  interview.messages.push({
    role: 'interviewer',
    content: greeting,
    timestamp: new Date(),
  });

  let audioBase64 = null;
  try {
    audioBase64 = await generateAudio(greeting);
  } catch (audioError) {
    console.error('Audio generation failed, continuing without audio:', audioError.message);
  }

  interview.lastAudio = audioBase64 || '';
  await interview.save();

  return {
    interviewId: interview._id,
    greeting: greeting,
    currentQuestion: 1,
    totalQuestions: questions.length,
    question: introQuestion,
    audio: audioBase64,
  };
};

export const submitAnswer = async (interviewId, userId, answerText) => {
  const interview = await Interview.findOne({ _id: interviewId, userId });
  if (!interview) throw new Error('Interview not found');
  if (interview.status === 'completed') throw new Error('Interview already completed');

  interview.messages.push({
    role: 'candidate',
    content: answerText,
    timestamp: new Date(),
  });

  const nextQuestionIndex = interview.currentQuestion;
  if (nextQuestionIndex >= interview.questions.length) {
    interview.status = 'completed';
    await interview.save();

    const farewellText = 'Thank you for completing the interview! I really enjoyed our conversation. Let me prepare your detailed feedback report.';
    let farewellAudio = null;
    try {
      farewellAudio = await generateAudio(farewellText);
    } catch (audioError) {
      console.error('Farewell audio failed:', audioError.message);
    }

    return { isComplete: true, message: farewellText, audio: farewellAudio };
  }

  const conversationHistory = buildConversationHistory(interview.messages);
  const nextQuestion = interview.questions[nextQuestionIndex];

  const followUpPrompt = FOLLOW_UP_PROMPT(interview.role, conversationHistory, nextQuestion.text);
  // If the transition text fails, we still advance to the already-generated
  // next question so the interview flow never gets stuck on the same step.
  let followUpResponse = FALLBACK_TRANSITION;
  try {
    followUpResponse = await askGemini(followUpPrompt);
  } catch (followUpError) {
    // Submit answer flow:
    // user answers -> backend stores candidate message -> backend tries to create
    // a short transition -> if that fails, we still return the next question.
    // Removing this catch would send the user back into an error state instead
    // of progressing through the interview.
    console.error('Follow-up generation failed, using fallback transition:', followUpError.message);
  }

  interview.messages.push({
    role: 'interviewer',
    content: followUpResponse,
    timestamp: new Date(),
  });

  interview.currentQuestion += 1;
  await interview.save();

  const spokenText = `${followUpResponse} ... ${nextQuestion.text}`;
  let audioBase64 = null;
  try {
    audioBase64 = await generateAudio(spokenText);
  } catch (audioError) {
    console.error('Audio generation failed, continuing without audio:', audioError.message);
  }

  interview.lastAudio = audioBase64 || '';
  await interview.save();

  return {
    isComplete: false,
    response: followUpResponse,
    currentQuestion: interview.currentQuestion,
    totalQuestions: interview.totalQuestions,
    question: nextQuestion,
    audio: audioBase64,
  };
};

export const submitCode = async (interviewId, userId, code, language) => {
  const interview = await Interview.findOne({ _id: interviewId, userId });
  if (!interview) {
    const error = new Error('Interview not found');
    error.statusCode = 404;
    throw error;
  }
  if (interview.status === 'completed') {
    const error = new Error('Interview already completed');
    error.statusCode = 400;
    throw error;
  }

  const questionIndex = interview.currentQuestion - 1;
  const question = interview.questions[questionIndex];
  const codeType = question.codeType || 'write';

  const evalPrompt = EVALUATE_CODE_PROMPT(question.text, code, language, codeType);
  let evaluation = buildFallbackCodeEvaluation();
  try {
    const evalResponse = await askGemini(evalPrompt);
    evaluation = parseGeminiJSON(evalResponse);
  } catch (evaluationError) {
    // Code questions still need a result object so the UI can render score and
    // feedback. This keeps the page stable even when AI grading is unavailable.
    console.error('Code evaluation failed, using fallback evaluation:', evaluationError.message);
  }

  interview.codeSubmissions.push({
    questionIndex,
    codeType,
    code,
    language,
    evaluation,
    timestamp: new Date(),
  });

  interview.messages.push({
    role: 'candidate',
    content: `[Code ${codeType} in ${language}] Score: ${evaluation.score}/100\n${code}`,
    timestamp: new Date(),
  });

  const nextQuestionIndex = interview.currentQuestion;
  if (nextQuestionIndex >= interview.questions.length) {
    interview.status = 'completed';
    await interview.save();

    const farewellText = 'Thank you for completing the interview! I really enjoyed our conversation. Let me prepare your detailed feedback report.';
    let farewellAudio = null;
    try {
      farewellAudio = await generateAudio(farewellText);
    } catch (audioError) {
      console.error('Farewell audio failed:', audioError.message);
    }

    return { evaluation, isComplete: true, audio: farewellAudio };
  }

  const conversationHistory = buildConversationHistory(interview.messages);
  const nextQuestion = interview.questions[nextQuestionIndex];

  const followUpPrompt = FOLLOW_UP_PROMPT(interview.role, conversationHistory, nextQuestion.text);
  // Code interviews need the same fallback or a failed transition leaves the
  // user on the same question even though the next question already exists.
  let followUpResponse = FALLBACK_TRANSITION;
  try {
    followUpResponse = await askGemini(followUpPrompt);
  } catch (followUpError) {
    // Code-submit uses the same protection as text-submit for the same reason:
    // transition text failure should not stop the interview from moving ahead.
    console.error('Follow-up generation failed, using fallback transition:', followUpError.message);
  }

  interview.messages.push({
    role: 'interviewer',
    content: followUpResponse,
    timestamp: new Date(),
  });

  interview.currentQuestion += 1;

  const spokenText = `${followUpResponse} ... ${nextQuestion.text}`;
  let audioBase64 = null;
  try {
    audioBase64 = await generateAudio(spokenText);
  } catch (audioError) {
    console.error('Audio generation failed:', audioError.message);
  }

  interview.lastAudio = audioBase64 || '';
  await interview.save();

  return {
    evaluation,
    isComplete: false,
    response: followUpResponse,
    currentQuestion: interview.currentQuestion,
    totalQuestions: interview.totalQuestions,
    question: nextQuestion,
    audio: audioBase64,
  };
};

export const endInterview = async (interviewId, userId) => {
  const interview = await Interview.findOne({ _id: interviewId, userId });
  if (!interview) {
    const error = new Error('Interview not found');
    error.statusCode = 404;
    throw error;
  }

  // Before this check, fallback feedback was saved and treated like final truth.
  // That meant even after Gemini came back, the app kept showing the mock report.
  // Now only real feedback is cached permanently; fallback feedback can be retried.
  if (
    interview.status === 'completed' &&
    interview.feedback &&
    !interview.feedback.isFallback
  ) {
    return {
      interviewId: interview._id,
      feedback: interview.feedback,
      overallScore: interview.overallScore,
    };
  }

  const conversationHistory = buildConversationHistory(interview.messages);

  let codeSubmissionsSummary = '';
  if (interview.codeSubmissions.length > 0) {
    codeSubmissionsSummary = interview.codeSubmissions
      .map((sub, i) => `Submission ${i + 1} (${sub.language}):\n${sub.code}\nEvaluation: ${JSON.stringify(sub.evaluation)}`)
      .join('\n\n');
  }

  const feedbackPrompt = FEEDBACK_PROMPT(interview.role, conversationHistory, codeSubmissionsSummary);
  let feedback = buildFallbackFeedback(interview);
  try {
    const feedbackResponse = await askGemini(feedbackPrompt);
    feedback = parseGeminiJSON(feedbackResponse);
  } catch (feedbackError) {
    // End interview flow:
    // backend asks Gemini for final review -> if it fails, we still return a
    // usable report object instead of breaking the feedback page entirely.
    console.error('Feedback generation failed, using fallback feedback:', feedbackError.message);
  }

  interview.feedback = feedback;
  interview.overallScore = feedback.overallScore || 0;
  interview.status = 'completed';
  await interview.save();

  return {
    interviewId: interview._id,
    feedback,
    overallScore: feedback.overallScore,
  };
};

export const getInterviewById = async (interviewId, userId) => {
  const interview = await Interview.findOne({ _id: interviewId, userId }).select('-__v');
  if (!interview) {
    const error = new Error('Interview not found');
    error.statusCode = 404;
    throw error;
  }
  return interview;
};


