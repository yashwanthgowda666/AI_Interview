import Interview from '../models/Interview.model.js';
import { askGemini } from './gemini.service.js';
import { generateAudio } from './murf.service.js';
import { parseGeminiJSON } from '../utils/prompts.utils.js';
import {
  ANALYZE_ANSWER_PROMPT,
  EVALUATE_CODE_PROMPT,
  FEEDBACK_PROMPT,
  GENERATE_QUESTIONS_PROMPT,
  INTERVIEW_GREETING_PROMPT,
  buildConversationHistory,
} from '../constants/prompts.js';

const CATEGORY_WEIGHTS = {
  contentAccuracy: 0.4,
  clarity: 0.2,
  depth: 0.2,
  communication: 0.1,
  confidence: 0.1,
};

const CATEGORY_LABELS = {
  contentAccuracy: 'Content Accuracy',
  clarity: 'Clarity',
  depth: 'Depth',
  communication: 'Communication',
  confidence: 'Confidence',
};

const clampScore = (score) =>
  Math.max(0, Math.min(100, Number.isFinite(Number(score)) ? Number(score) : 0));

const weightedScoreTo100 = (categoryScores) =>
  Math.round(
    Object.entries(CATEGORY_WEIGHTS).reduce(
      (total, [key, weight]) =>
        total + (clampScore(categoryScores?.[key]) / 100) * weight,
      0
    ) * 100
  );

const normalizeCategoryScores = (scores = {}) => ({
  contentAccuracy: clampScore(scores.contentAccuracy),
  clarity: clampScore(scores.clarity),
  depth: clampScore(scores.depth),
  communication: clampScore(scores.communication),
  confidence: clampScore(scores.confidence),
});

const toCategoryComments = (scores, sourceComments = {}) =>
  Object.keys(CATEGORY_WEIGHTS).reduce((acc, key) => {
    acc[key] = {
      score: clampScore(scores[key]),
      comment: sourceComments[key] || `${CATEGORY_LABELS[key]} was assessed from your interview responses.`,
    };
    return acc;
  }, {});

const sentenceCount = (text) =>
  (text || '')
    .split(/[.!?]+/)
    .map((part) => part.trim())
    .filter(Boolean).length;

const tokenize = (text) =>
  (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2);

const uniqueCount = (items) => new Set(items).size;

const normalizeWhitespace = (text) => (text || '').replace(/\s+/g, ' ').trim();

const stripSummaryPrefix = (text) =>
  normalizeWhitespace(text).replace(
    /^(you said|the candidate said|candidate said|the candidate mentioned|candidate mentioned|they said)\s+/i,
    ''
  );

const dedupeSentences = (text) => {
  const seen = new Set();
  return normalizeWhitespace(text)
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => {
      if (!sentence) return false;
      const key = sentence.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(' ')
    .trim();
};

const truncateWords = (text, maxWords = 24) => {
  const words = normalizeWhitespace(text).split(' ').filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}...`;
};

const stripTrailingPromptFromGreeting = (greeting) =>
  normalizeWhitespace(greeting).replace(
    /(let'?s start with the basics[^.!?]*tell me about yourself[^.!?]*[.!?]?|tell me about yourself[^.!?]*[.!?]?)$/i,
    ''
  ).trim();

const buildOpeningPrompt = (greeting, questionText) => {
  const cleanGreeting = stripTrailingPromptFromGreeting(greeting);
  return [cleanGreeting, normalizeWhitespace(questionText)]
    .filter(Boolean)
    .join(' ')
    .trim();
};

const buildHeuristicSummary = (answerText) => {
  const cleaned = normalizeWhitespace(answerText);
  if (!cleaned) {
    return 'You gave a very short answer without enough detail.';
  }

  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  const uniqueSentences = sentences.filter((sentence, index) => {
    const normalizedSentence = sentence.toLowerCase();
    return (
      normalizedSentence.length > 8 &&
      sentences.findIndex((item) => item.toLowerCase() === normalizedSentence) === index
    );
  });

  const selected = [];
  let wordCount = 0;

  for (const sentence of uniqueSentences) {
    const sentenceWords = sentence.split(/\s+/).filter(Boolean).length;
    if (selected.length >= 2 || wordCount + sentenceWords > 26) {
      break;
    }
    selected.push(sentence.replace(/[.?!]+$/, ''));
    wordCount += sentenceWords;
  }

  const summary = selected.join('. ').trim() || cleaned;
  return truncateWords(summary, 24);
};

const sanitizeSummary = (summary, answerText) => {
  const cleanedSummary = truncateWords(dedupeSentences(stripSummaryPrefix(summary)), 24);
  if (!cleanedSummary) {
    return buildHeuristicSummary(answerText);
  }
  return cleanedSummary;
};

const sanitizeImprovement = (improvement) =>
  truncateWords(
    dedupeSentences(
      normalizeWhitespace(improvement).replace(
        /^(improvement|improve by|you should|candidate should)\s*:?\s*/i,
        ''
      )
    ),
    22
  );

const buildAcknowledgementText = (analysis) => {
  const summary = sanitizeSummary(analysis.summary, analysis.answerText || '');
  const improvement = sanitizeImprovement(analysis.improvement);
  const parts = [];

  if (summary) {
    parts.push(`You highlighted ${summary.replace(/^[a-z]/, (char) => char.toLowerCase())}.`);
  }

  if (improvement) {
    parts.push(`To strengthen it, ${improvement.replace(/^[A-Z]/, (char) => char.toLowerCase())}.`);
  }

  return parts.join(' ').trim();
};

const keywordOverlapRatio = (questionText, answerText) => {
  const questionTokens = new Set(tokenize(questionText));
  const answerTokens = tokenize(answerText);
  if (questionTokens.size === 0 || answerTokens.length === 0) return 0;

  const overlap = uniqueCount(answerTokens.filter((token) => questionTokens.has(token)));
  return overlap / questionTokens.size;
};

const buildHeuristicAnswerEvaluation = (question, answerText) => {
  const normalizedAnswer = (answerText || '').trim();
  const words = tokenize(normalizedAnswer);
  const wordCount = words.length;
  const sentences = sentenceCount(normalizedAnswer);
  const overlap = keywordOverlapRatio(question?.text || '', normalizedAnswer);
  const hasStructuredLanguage = /\b(first|second|because|therefore|trade-?off|example|impact|approach)\b/i.test(
    normalizedAnswer
  );
  const fillerPenalty = /\b(idk|don't know|not sure|maybe|probably)\b/i.test(normalizedAnswer)
    ? 10
    : 0;

  const categoryScores = normalizeCategoryScores({
    contentAccuracy: 20 + overlap * 45 + Math.min(wordCount, 120) * 0.12 - fillerPenalty,
    clarity: 25 + Math.min(sentences, 5) * 12 + (hasStructuredLanguage ? 10 : 0) - fillerPenalty,
    depth: 15 + Math.min(wordCount, 180) * 0.22 + (hasStructuredLanguage ? 8 : 0) - fillerPenalty,
    communication: 30 + Math.min(wordCount, 100) * 0.15 + Math.min(sentences, 4) * 5 - fillerPenalty,
    confidence: 28 + (hasStructuredLanguage ? 10 : 0) + Math.min(wordCount, 80) * 0.12 - fillerPenalty,
  });

  const summary =
    normalizedAnswer.length > 0
      ? buildHeuristicSummary(normalizedAnswer)
      : 'You gave a very short answer without enough detail.';

  const improvement =
    wordCount < 25
      ? 'Add a concrete example, clear reasoning, and measurable outcome.'
      : overlap < 0.2
      ? 'Tie your answer more directly to the question and role requirements.'
      : 'Go one level deeper on tradeoffs, impact, and implementation detail.';

  return {
    summary,
    improvement,
    categoryScores,
    strengths: [
      hasStructuredLanguage
        ? 'You gave at least some structure to your answer.'
        : 'You attempted to address the question directly.',
    ],
    weaknesses: [improvement],
    isFallback: true,
  };
};

const buildFallbackQuestions = (role) => {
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
  `Hi ${candidateName}, I'm Natalie, and I'll be your interviewer today for the ${role} position. Take your time and feel comfortable.`;

const buildQuestionTransition = (analysis, nextQuestion) => {
  const acknowledgement = buildAcknowledgementText(analysis);
  return [acknowledgement, `Let's move to the next question. ${nextQuestion.text}`]
    .filter(Boolean)
    .join(' ')
    .trim();
};

const buildInterviewerSummaryText = (analysis) => {
  return buildAcknowledgementText(analysis);
};

const buildFallbackCodeEvaluation = (question, code, language, codeType) => {
  const heuristic = buildHeuristicAnswerEvaluation(question, code);
  const isCorrect =
    heuristic.categoryScores.contentAccuracy >= 70 &&
    heuristic.categoryScores.depth >= 60;

  return {
    isCorrect,
    score: Math.round(
      heuristic.categoryScores.contentAccuracy * 0.6 +
        heuristic.categoryScores.depth * 0.25 +
        heuristic.categoryScores.clarity * 0.15
    ),
    feedback: isCorrect
      ? 'Your solution appears directionally correct, but it should still be validated with test cases.'
      : 'Your submission is incomplete or misses key correctness details.',
    suggestions: heuristic.improvement,
    summary: heuristic.summary,
    improvement: heuristic.improvement,
    categoryScores: heuristic.categoryScores,
    isFallback: true,
  };
};

const buildInProgressResponse = (interview, currentQuestionOverride = null) => {
  const currentQuestionNumber = currentQuestionOverride || interview.currentQuestion;
  const question = interview.questions[currentQuestionNumber - 1] || null;
  const lastInterviewerMessage = [...interview.messages]
    .reverse()
    .find((message) => message.role === 'interviewer');

  return {
    isComplete: false,
    response: lastInterviewerMessage?.content || question?.text || '',
    spokenText: interview.lastSpokenText || question?.text || '',
    currentQuestion: currentQuestionNumber,
    totalQuestions: interview.totalQuestions,
    question,
    audio: interview.lastAudio || null,
    interviewId: interview._id,
  };
};

const buildCompletionResponse = (lastEvaluation = null) => ({
  isComplete: true,
  message:
    'Thank you for completing the interview. I have everything I need and I am preparing your detailed feedback report now.',
  audio: null,
  spokenText:
    'Thank you for completing the interview. I have everything I need and I am preparing your detailed feedback report now.',
  evaluation: lastEvaluation,
});

const getDuplicateOrRecoveryResponse = async ({
  interviewId,
  userId,
  requestId,
  expectedCurrentQuestion,
}) => {
  const latestInterview = await Interview.findOne({ _id: interviewId, userId });
  if (!latestInterview) {
    const error = new Error('Interview not found');
    error.statusCode = 404;
    throw error;
  }

  if (
    requestId &&
    latestInterview.lastProcessedRequestId === requestId &&
    latestInterview.lastProcessedResponse
  ) {
    return latestInterview.lastProcessedResponse;
  }

  if (latestInterview.status === 'completed') {
    return latestInterview.lastProcessedResponse || buildCompletionResponse();
  }

  console.info(
    `[interview][stale] requestId=${requestId} interviewId=${interviewId} expected=${expectedCurrentQuestion} actual=${latestInterview.currentQuestion}`
  );

  return buildInProgressResponse(latestInterview);
};

const createEvaluationRecord = ({
  questionNumber,
  question,
  answerText,
  summary,
  improvement,
  categoryScores,
  strengths = [],
  weaknesses = [],
  codeEvaluation = null,
  isFallback = false,
}) => ({
  questionNumber,
  questionText: question?.text || '',
  questionType: question?.type || 'technical',
  isCodeQuestion: Boolean(question?.isCodeQuestion),
  answer: answerText,
  summary,
  improvement,
  categoryScores: normalizeCategoryScores(categoryScores),
  weightedScore: weightedScoreTo100(categoryScores),
  strengths,
  weaknesses,
  codeEvaluation,
  isFallback,
  createdAt: new Date(),
});

const analyzeAnswer = async (role, question, answerText, conversationHistory) => {
  try {
    const response = await askGemini(
      ANALYZE_ANSWER_PROMPT(role, question, answerText, conversationHistory)
    );
    const parsed = parseGeminiJSON(response);
    return {
      summary: sanitizeSummary(parsed.summary, answerText),
      improvement: sanitizeImprovement(parsed.improvement),
      categoryScores: normalizeCategoryScores(parsed.categoryScores),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
      weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses : [],
      answerText,
      isFallback: false,
    };
  } catch (error) {
    console.error('Answer analysis failed, using heuristic fallback:', error.message);
    return {
      ...buildHeuristicAnswerEvaluation(question, answerText),
      answerText,
    };
  }
};

const evaluateCodeAnswer = async (question, code, language, codeType) => {
  try {
    const response = await askGemini(
      EVALUATE_CODE_PROMPT(question.text, code, language, codeType)
    );
    const parsed = parseGeminiJSON(response);
    return {
      isCorrect: Boolean(parsed.isCorrect),
      score: clampScore(parsed.score),
      feedback: parsed.feedback || 'Your submission was reviewed.',
      suggestions: parsed.suggestions || '',
      summary: sanitizeSummary(parsed.summary, code) || 'You provided a code-based answer.',
      improvement:
        sanitizeImprovement(parsed.improvement) ||
        'add more correctness and implementation detail.',
      categoryScores: normalizeCategoryScores(parsed.categoryScores),
      isFallback: false,
    };
  } catch (error) {
    console.error('Code evaluation failed, using heuristic fallback:', error.message);
    return buildFallbackCodeEvaluation(question, code, language, codeType);
  }
};

const aggregateEvaluations = (evaluations = []) => {
  if (evaluations.length === 0) {
    const zeroScores = normalizeCategoryScores();
    return {
      overallScore: 0,
      averagedScores: zeroScores,
      categoryScores: toCategoryComments(zeroScores),
    };
  }

  const totals = evaluations.reduce(
    (acc, evaluation) => {
      Object.keys(CATEGORY_WEIGHTS).forEach((key) => {
        acc[key] += clampScore(evaluation.categoryScores?.[key]);
      });
      return acc;
    },
    normalizeCategoryScores()
  );

  const averages = Object.keys(CATEGORY_WEIGHTS).reduce((acc, key) => {
    acc[key] = Math.round(totals[key] / evaluations.length);
    return acc;
  }, {});

  return {
    overallScore: weightedScoreTo100(averages),
    averagedScores: averages,
    categoryScores: toCategoryComments(
      averages,
      Object.keys(CATEGORY_WEIGHTS).reduce((acc, key) => {
        acc[key] = `Average ${CATEGORY_LABELS[key].toLowerCase()} across ${evaluations.length} answered question${evaluations.length === 1 ? '' : 's'}.`;
        return acc;
      }, {})
    ),
  };
};

const buildFallbackFeedback = (interview) => {
  const { overallScore, averagedScores, categoryScores } = aggregateEvaluations(
    interview.answerEvaluations || []
  );
  const lastEvaluations = (interview.answerEvaluations || []).slice(-2);

  return {
    isFallback: true,
    overallScore,
    categoryScores,
    questionEvaluations: interview.answerEvaluations || [],
    strengths:
      lastEvaluations.flatMap((evaluation) => evaluation.strengths || []).slice(0, 3) ||
      [],
    areasOfImprovement:
      lastEvaluations.flatMap((evaluation) => evaluation.weaknesses || []).slice(0, 3) ||
      [],
    finalAssessment:
      overallScore >= 70
        ? 'You showed solid fundamentals overall, but a few answers still needed sharper detail and stronger evidence.'
        : overallScore >= 45
        ? 'Your interview showed some good instincts, but your answers were inconsistent in accuracy and depth.'
        : 'Your interview needs significant improvement, especially in delivering accurate, well-supported, and structured answers.',
    averagedScores,
  };
};

const buildFinalFeedback = (rawFeedback, interview) => {
  const aggregate = aggregateEvaluations(interview.answerEvaluations || []);
  const categoryComments = Object.keys(CATEGORY_WEIGHTS).reduce((acc, key) => {
    acc[key] =
      rawFeedback?.categoryScores?.[key]?.comment ||
      aggregate.categoryScores[key].comment;
    return acc;
  }, {});

  return {
    isFallback: false,
    overallScore: aggregate.overallScore,
    categoryScores: toCategoryComments(aggregate.averagedScores, categoryComments),
    questionEvaluations: interview.answerEvaluations || [],
    strengths: Array.isArray(rawFeedback?.strengths) ? rawFeedback.strengths : [],
    areasOfImprovement: Array.isArray(rawFeedback?.areasOfImprovement)
      ? rawFeedback.areasOfImprovement
      : [],
    finalAssessment:
      rawFeedback?.finalAssessment ||
      'Your interview has been evaluated using the recorded question-by-question performance.',
  };
};

const buildNextQuestionResponse = async ({
  interview,
  userId,
  requestId,
  beforeQuestion,
  candidateMessage,
  evaluationRecord,
  extraPush = {},
  responseEvaluation = null,
}) => {
  const nextQuestionIndex = beforeQuestion;

  if (nextQuestionIndex >= interview.questions.length) {
    const completionResponse = buildCompletionResponse(responseEvaluation);

    const completedInterview = await Interview.findOneAndUpdate(
      {
        _id: interview._id,
        userId,
        status: 'in_progress',
        currentQuestion: beforeQuestion,
      },
      {
        $push: {
          messages: candidateMessage,
          answerEvaluations: evaluationRecord,
          ...extraPush,
        },
        $set: {
          status: 'completed',
          lastProcessedRequestId: requestId,
          lastProcessedResponse: completionResponse,
          lastAudio: '',
          lastSpokenText: completionResponse.spokenText,
        },
      },
      { returnDocument: 'after' }
    );

    if (!completedInterview) {
      return getDuplicateOrRecoveryResponse({
        interviewId: interview._id,
        userId,
        requestId,
        expectedCurrentQuestion: beforeQuestion,
      });
    }

    return completionResponse;
  }

  const nextQuestion = interview.questions[nextQuestionIndex];
  const spokenText = buildQuestionTransition(evaluationRecord, nextQuestion);
  let audioBase64 = null;

  try {
    audioBase64 = await generateAudio(spokenText);
  } catch (error) {
    console.error('Audio generation failed for next question:', error.message);
  }

  const interviewerText = buildInterviewerSummaryText(evaluationRecord);
  const responsePayload = {
    isComplete: false,
    response: interviewerText,
    spokenText,
    currentQuestion: beforeQuestion + 1,
    totalQuestions: interview.totalQuestions,
    question: nextQuestion,
    audio: audioBase64,
    interviewId: interview._id,
    evaluation: responseEvaluation || evaluationRecord,
  };

  const updatedInterview = await Interview.findOneAndUpdate(
    {
      _id: interview._id,
      userId,
      status: 'in_progress',
      currentQuestion: beforeQuestion,
    },
    {
      $push: {
        messages: {
          $each: [
            candidateMessage,
            {
              role: 'interviewer',
              content: interviewerText,
              timestamp: new Date(),
            },
          ],
        },
        answerEvaluations: evaluationRecord,
        ...extraPush,
      },
      $set: {
        currentQuestion: beforeQuestion + 1,
        lastProcessedRequestId: requestId,
        lastProcessedResponse: responsePayload,
        lastAudio: audioBase64 || '',
        lastSpokenText: spokenText,
      },
    },
    { returnDocument: 'after' }
  );

  if (!updatedInterview) {
    return getDuplicateOrRecoveryResponse({
      interviewId: interview._id,
      userId,
      requestId,
      expectedCurrentQuestion: beforeQuestion,
    });
  }

  return responsePayload;
};

export const startInterview = async (
  userId,
  role,
  resumeText,
  candidateName,
  totalQuestions = 5,
  difficulty = 'medium'
) => {
  const questionsPrompt = GENERATE_QUESTIONS_PROMPT(
    role,
    resumeText,
    totalQuestions,
    difficulty
  );

  let aiQuestions = buildFallbackQuestions(role).slice(
    0,
    Math.max(totalQuestions - 1, 1)
  );

  try {
    const questionsResponse = await askGemini(questionsPrompt);
    aiQuestions = parseGeminiJSON(questionsResponse);
  } catch (error) {
    console.error('Question generation failed, using fallback questions:', error.message);
  }

  const introQuestion = {
    text: "Tell me about yourself - your background, what you're currently working on, and what excites you about this role.",
    type: 'behavioral',
    isCodeQuestion: false,
  };
  const questions = [introQuestion, ...aiQuestions];

  const interview = await Interview.create({
    userId,
    role,
    difficulty,
    resumeText,
    totalQuestions: questions.length,
    currentQuestion: 1,
    questions,
    status: 'in_progress',
  });

  let greeting = buildFallbackGreeting(role, candidateName);
  try {
    greeting = await askGemini(INTERVIEW_GREETING_PROMPT(role, candidateName));
  } catch (error) {
    console.error('Greeting generation failed, using fallback greeting:', error.message);
  }

  const spokenText = buildOpeningPrompt(greeting, introQuestion.text);
  let audioBase64 = null;
  try {
    audioBase64 = await generateAudio(spokenText);
  } catch (error) {
    console.error('Audio generation failed, continuing with speech fallback:', error.message);
  }

  interview.messages.push({
    role: 'interviewer',
    content: spokenText,
    timestamp: new Date(),
  });
  interview.lastAudio = audioBase64 || '';
  interview.lastSpokenText = spokenText;
  await interview.save();

  return {
    interviewId: interview._id,
    greeting,
    currentQuestion: 1,
    totalQuestions: questions.length,
    question: introQuestion,
    audio: audioBase64,
    spokenText,
  };
};

export const submitAnswer = async (
  interviewId,
  userId,
  answerText,
  requestId,
  expectedCurrentQuestion
) => {
  const interview = await Interview.findOne({ _id: interviewId, userId });
  if (!interview) throw new Error('Interview not found');
  if (interview.status === 'completed') throw new Error('Interview already completed');

  if (
    requestId &&
    interview.lastProcessedRequestId === requestId &&
    interview.lastProcessedResponse
  ) {
    return interview.lastProcessedResponse;
  }

  const beforeQuestion = Number(expectedCurrentQuestion) || interview.currentQuestion;
  const questionIndex = beforeQuestion - 1;
  const currentQuestion = interview.questions[questionIndex];
  const candidateMessage = {
    role: 'candidate',
    content: answerText,
    timestamp: new Date(),
  };

  const conversationHistory = buildConversationHistory([
    ...interview.messages,
    candidateMessage,
  ]);
  const analysis = await analyzeAnswer(
    interview.role,
    currentQuestion,
    answerText,
    conversationHistory
  );

  const evaluationRecord = createEvaluationRecord({
    questionNumber: beforeQuestion,
    question: currentQuestion,
    answerText,
    summary: analysis.summary,
    improvement: analysis.improvement,
    categoryScores: analysis.categoryScores,
    strengths: analysis.strengths,
    weaknesses: analysis.weaknesses,
    isFallback: analysis.isFallback,
  });

  return buildNextQuestionResponse({
    interview,
    userId,
    requestId,
    beforeQuestion,
    candidateMessage,
    evaluationRecord,
  });
};

export const submitCode = async (
  interviewId,
  userId,
  code,
  language,
  requestId,
  expectedCurrentQuestion
) => {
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

  if (
    requestId &&
    interview.lastProcessedRequestId === requestId &&
    interview.lastProcessedResponse
  ) {
    return interview.lastProcessedResponse;
  }

  const beforeQuestion = Number(expectedCurrentQuestion) || interview.currentQuestion;
  const questionIndex = beforeQuestion - 1;
  const question = interview.questions[questionIndex];
  if (!question) {
    const error = new Error('Question not found for this submission');
    error.statusCode = 400;
    throw error;
  }

  const codeType = question.codeType || 'write';
  const evaluation = await evaluateCodeAnswer(question, code, language, codeType);
  const codeSubmission = {
    questionIndex,
    codeType,
    code,
    language,
    evaluation,
    timestamp: new Date(),
  };
  const candidateMessage = {
    role: 'candidate',
    content: `[Code ${codeType} in ${language}] Score: ${evaluation.score}/100\n${code}`,
    timestamp: new Date(),
  };

  const evaluationRecord = createEvaluationRecord({
    questionNumber: beforeQuestion,
    question,
    answerText: code,
    summary: evaluation.summary,
    improvement: evaluation.improvement,
    categoryScores: evaluation.categoryScores,
    strengths: [evaluation.feedback],
    weaknesses: evaluation.suggestions ? [evaluation.suggestions] : [],
    codeEvaluation: evaluation,
    isFallback: evaluation.isFallback,
  });

  return buildNextQuestionResponse({
    interview,
    userId,
    requestId,
    beforeQuestion,
    candidateMessage,
    evaluationRecord,
    extraPush: {
      codeSubmissions: codeSubmission,
    },
    responseEvaluation: evaluation,
  });
};

export const endInterview = async (interviewId, userId) => {
  const interview = await Interview.findOne({ _id: interviewId, userId });
  if (!interview) {
    const error = new Error('Interview not found');
    error.statusCode = 404;
    throw error;
  }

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
  const codeSubmissionsSummary =
    interview.codeSubmissions.length > 0
      ? interview.codeSubmissions
          .map(
            (submission, index) =>
              `Submission ${index + 1} (${submission.language}):\n${submission.code}\nEvaluation: ${JSON.stringify(submission.evaluation)}`
          )
          .join('\n\n')
      : '';

  let feedback = buildFallbackFeedback(interview);

  try {
    const feedbackResponse = await askGemini(
      FEEDBACK_PROMPT(interview.role, conversationHistory, codeSubmissionsSummary)
    );
    const rawFeedback = parseGeminiJSON(feedbackResponse);
    feedback = buildFinalFeedback(rawFeedback, interview);
  } catch (error) {
    console.error('Feedback generation failed, using aggregated fallback:', error.message);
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
