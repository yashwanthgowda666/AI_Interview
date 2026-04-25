const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'src/services/interview.service.js');
let content = fs.readFileSync(filePath, 'utf8');

// 1. Refactor buildFallbackFeedback
const fallbackFeedbackStart = content.indexOf('const buildFallbackFeedback = (interview) => {');
const fallbackFeedbackEnd = content.indexOf('const buildInProgressResponse');
if (fallbackFeedbackStart > -1 && fallbackFeedbackEnd > -1) {
  const newFallbackFeedback = `const buildFallbackFeedback = (interview) => {
  const answeredCount = interview.messages.filter(
    (message) => message.role === 'candidate'
  ).length;
  const totalQuestions = Math.max(interview.totalQuestions || 1, 1);
  const completionRatio = Math.min(answeredCount / totalQuestions, 1);
  const overallScore = Math.max(20, Math.round(completionRatio * 100));

  return {
    isFallback: true,
    overallScore,
    categoryScores: {
      contentAccuracy: {
        score: Math.max(20, Math.round(overallScore * 0.9)),
        comment: 'A detailed AI review was unavailable, so this score is estimated from interview completion.',
      },
      clarity: {
        score: Math.max(20, Math.round(overallScore * 0.95)),
        comment: 'This fallback score is based on how much of the interview was completed while the detailed AI reviewer was unavailable.',
      },
      depth: {
        score: Math.max(20, Math.round(overallScore * 0.85)),
        comment: 'The fallback evaluator lowers scores when fewer questions are answered or completed.',
      },
      communication: {
        score: Math.max(20, Math.round(overallScore * 0.95)),
        comment: 'This fallback report estimates communication from interview completion while AI scoring is unavailable.',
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
  };
};

`;
  content = content.substring(0, fallbackFeedbackStart) + newFallbackFeedback + content.substring(fallbackFeedbackEnd);
  console.log('Fixed buildFallbackFeedback');
}

// 2. Refactor submitAnswer
const submitAnswerStart = content.indexOf('export const submitAnswer = async (');
const submitCodeStart = content.indexOf('export const submitCode = async (');

if (submitAnswerStart > -1 && submitCodeStart > -1) {
  const newSubmitAnswer = `export const submitAnswer = async (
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
  const timestamp = new Date();
  const candidateMessage = {
    role: 'candidate',
    content: answerText,
    timestamp,
  };

  const nextQuestionIndex = beforeQuestion;
  if (nextQuestionIndex >= interview.questions.length) {
    const completionResponse = buildCompletionResponse();
    const completedInterview = await Interview.findOneAndUpdate(
      {
        _id: interviewId,
        userId,
        status: 'in_progress',
        currentQuestion: beforeQuestion,
      },
      {
        $push: {
          messages: candidateMessage,
        },
        $set: {
          status: 'completed',
          lastProcessedRequestId: requestId,
          lastProcessedResponse: completionResponse,
        },
      },
      { new: true }
    );

    if (!completedInterview) {
      return getDuplicateOrRecoveryResponse({
        interviewId,
        userId,
        requestId,
        expectedCurrentQuestion: beforeQuestion,
      });
    }

    return completionResponse;
  }

  const nextQuestion = interview.questions[nextQuestionIndex];
  const conversationHistory = buildConversationHistory([...interview.messages, candidateMessage]);
  
  let followUpText = FALLBACK_TRANSITION;
  try {
    const followUpPrompt = FOLLOW_UP_PROMPT(interview.role, conversationHistory, nextQuestion);
    followUpText = await askGemini(followUpPrompt);
  } catch (err) {
    console.error('Follow up generation failed:', err.message);
  }

  const spokenText = \`\${followUpText} ... \${nextQuestion.text}\`;
  
  let audioBase64 = null;
  try {
    audioBase64 = await generateAudio(spokenText);
  } catch (err) {
    console.error('Audio generation failed:', err.message);
  }

  const responsePayload = {
    isComplete: false,
    response: followUpText,
    currentQuestion: beforeQuestion + 1,
    totalQuestions: interview.totalQuestions,
    question: nextQuestion,
    audio: audioBase64,
    interviewId: interview._id,
  };

  const updatedInterview = await Interview.findOneAndUpdate(
    {
      _id: interviewId,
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
              content: followUpText,
              timestamp: new Date(),
            },
          ],
        },
      },
      $set: {
        currentQuestion: beforeQuestion + 1,
        lastProcessedRequestId: requestId,
        lastProcessedResponse: responsePayload,
        lastAudio: audioBase64 || '',
      },
    },
    { new: true }
  );

  if (!updatedInterview) {
    return getDuplicateOrRecoveryResponse({
      interviewId,
      userId,
      requestId,
      expectedCurrentQuestion: beforeQuestion,
    });
  }

  return responsePayload;
};

`;
  content = content.substring(0, submitAnswerStart) + newSubmitAnswer + content.substring(submitCodeStart);
  console.log('Fixed submitAnswer');
}

// 3. Refactor submitCode
// We need to replace from export const submitCode = async ( to export const endInterview = async
content = fs.readFileSync(filePath, 'utf8'); // Wait, we mutated it in memory but let's refresh indexes since lengths changed. Let's operate directly on the memory string

const refetchedSubmitCodeStart = content.indexOf('export const submitCode = async (');
const endInterviewStart = content.indexOf('export const endInterview = async (');

if (refetchedSubmitCodeStart > -1 && endInterviewStart > -1) {
  const newSubmitCode = \`export const submitCode = async (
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

  // Evaluate the code using Gemini
  let evaluation = buildFallbackCodeEvaluation();
  try {
    const evalPrompt = EVALUATE_CODE_PROMPT(question.text, code, language, codeType);
    const evalRes = await askGemini(evalPrompt);
    evaluation = parseGeminiJSON(evalRes);
  } catch (err) {
    console.error('Code evaluation failed:', err.message);
  }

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
    content: \\\`[Code \\\${codeType} in \\\${language}] Score: \\\${evaluation.score}/100\\n\\\${code}\\\`,
    timestamp: new Date(),
  };

  const nextQuestionIndex = beforeQuestion;
  if (nextQuestionIndex >= interview.questions.length) {
    const completionResponse = {
      ...buildCompletionResponse(),
      evaluation,
    };

    const completedInterview = await Interview.findOneAndUpdate(
      {
        _id: interviewId,
        userId,
        status: 'in_progress',
        currentQuestion: beforeQuestion,
      },
      {
        $push: {
          codeSubmissions: codeSubmission,
          messages: candidateMessage,
        },
        $set: {
          status: 'completed',
          lastProcessedRequestId: requestId,
          lastProcessedResponse: completionResponse,
        },
      },
      { new: true }
    );

    if (!completedInterview) {
      return getDuplicateOrRecoveryResponse({
        interviewId,
        userId,
        requestId,
        expectedCurrentQuestion: beforeQuestion,
      });
    }

    return completionResponse;
  }

  const nextQuestion = interview.questions[nextQuestionIndex];
  const conversationHistory = buildConversationHistory([...interview.messages, candidateMessage]);
  
  let followUpText = FALLBACK_TRANSITION;
  try {
    const followUpPrompt = FOLLOW_UP_PROMPT(interview.role, conversationHistory, nextQuestion);
    followUpText = await askGemini(followUpPrompt);
  } catch (err) {
    console.error('Follow up generation failed for code:', err.message);
  }

  const spokenText = \\\`\\\${followUpText} ... \\\${nextQuestion.text}\\\`;
  
  let audioBase64 = null;
  try {
    audioBase64 = await generateAudio(spokenText);
  } catch (err) {
    console.error('Audio generation failed for code:', err.message);
  }

  const responsePayload = {
    evaluation,
    isComplete: false,
    response: followUpText,
    currentQuestion: beforeQuestion + 1,
    totalQuestions: interview.totalQuestions,
    question: nextQuestion,
    audio: audioBase64,
    interviewId: interview._id,
  };

  const updatedInterview = await Interview.findOneAndUpdate(
    {
      _id: interviewId,
      userId,
      status: 'in_progress',
      currentQuestion: beforeQuestion,
    },
    {
      $push: {
        codeSubmissions: codeSubmission,
        messages: {
          $each: [
            candidateMessage,
            {
              role: 'interviewer',
              content: followUpText,
              timestamp: new Date(),
            },
          ],
        },
      },
      $set: {
        currentQuestion: beforeQuestion + 1,
        lastProcessedRequestId: requestId,
        lastProcessedResponse: responsePayload,
        lastAudio: audioBase64 || '',
      },
    },
    { new: true }
  );

  if (!updatedInterview) {
    return getDuplicateOrRecoveryResponse({
      interviewId,
      userId,
      requestId,
      expectedCurrentQuestion: beforeQuestion,
    });
  }

  return responsePayload;
};

\`;
  content = content.substring(0, refetchedSubmitCodeStart) + newSubmitCode + content.substring(endInterviewStart);
  console.log('Fixed submitCode');
}

// 4. Remove scheduleAudioGeneration
const scheduleStart = content.indexOf('const scheduleAudioGeneration = ({');
const scheduleEnd = content.indexOf('const getDuplicateOrRecoveryResponse');
if (scheduleStart > -1 && scheduleEnd > -1) {
  content = content.substring(0, scheduleStart) + content.substring(scheduleEnd);
  console.log('Removed scheduleAudioGeneration');
}

fs.writeFileSync(filePath, content);
console.log('Done refactoring!');
