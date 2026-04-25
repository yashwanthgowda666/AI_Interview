import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  getInterview,
  submitTextAnswer,
  transcribeAudio,
  submitCode,
  endInterview,
} from '../../services/interviewService.js';
import VoiceRecorder from '../../components/VoiceRecorder';
import CodeEditor from '../../components/CodeEditor';
import { FaUserTie } from 'react-icons/fa';
import {
  BsRecordCircleFill,
  BsKeyboardFill,
  BsCodeSlash,
  BsCheck,
  BsCheckCircleFill,
  BsXCircleFill,
} from 'react-icons/bs';
import toast from 'react-hot-toast';
import ttsController from '../../services/ttsController.js';
import './index.css';

const STATE_SPEAKING = 'speaking';
const STATE_THINKING = 'thinking';
const STATE_LISTENING = 'listening';
const STATE_FAREWELL = 'farewell';

function InterviewPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [ending, setEnding] = useState(false);

  const [interviewerState, setInterviewerState] = useState(STATE_SPEAKING);

  const [showTextFallback, setShowTextFallback] = useState(false);
  const [textAnswer, setTextAnswer] = useState('');

  const [code, setCode] = useState('');
  const [codeLanguage, setCodeLanguage] = useState('javascript');
  const [codeEvaluation, setCodeEvaluation] = useState(null);
  const [currentSpeechSegments, setCurrentSpeechSegments] = useState([]);

  const [currentQuestionNum, setCurrentQuestionNum] = useState(1);
  const [totalQuestions, setTotalQuestions] = useState(5);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [interviewerText, setInterviewerText] = useState('');
  const [farewellMessage, setFarewellMessage] = useState('');

  const speechTurnRef = useRef(0);

  const runSpeechTurn = async (segments, onComplete) => {
    const cleanSegments = (segments || []).filter(
      (segment) => typeof segment === 'string' && segment.trim().length > 0
    );

    setCurrentSpeechSegments(cleanSegments);

    if (cleanSegments.length === 0 || !ttsController) {
      onComplete?.();
      return;
    }

    const turnId = speechTurnRef.current + 1;
    speechTurnRef.current = turnId;
    setInterviewerState(STATE_SPEAKING);

    try {
      await ttsController.playSequence(cleanSegments);
    } catch (error) {
      if (
        !ttsController.isCancelledError(error) &&
        !ttsController.isTransientError?.(error)
      ) {
        console.error('Speech playback failed:', error.message);
        toast.error('Voice playback failed. Please try "Hear Again".');
      }
    } finally {
      if (speechTurnRef.current === turnId) {
        onComplete?.();
      }
    }
  };

  useEffect(() => {
    let isActive = true;

    const loadInterview = async () => {
      try {
        const data = await getInterview(id);
        if (!isActive) return;
        setCurrentQuestionNum(data.currentQuestion);
        setTotalQuestions(data.totalQuestions);

        if (data.questions && data.questions.length > 0) {
          const questionIndex = data.currentQuestion - 1;
          setCurrentQuestion(data.questions[questionIndex] || data.questions[0]);
        }

        const interviewerMsgs = data.messages.filter(
          (message) => message.role === 'interviewer'
        );
        if (interviewerMsgs.length > 0) {
          setInterviewerText(interviewerMsgs[interviewerMsgs.length - 1].content);
        }

        const spokenText = location.state?.spokenText || data.lastSpokenText || '';

        if (spokenText) {
          runSpeechTurn([spokenText], () => {
            if (isActive) {
              setInterviewerState(STATE_LISTENING);
            }
          });
        } else {
          setInterviewerState(STATE_LISTENING);
        }
      } catch (error) {
        if (!isActive) return;
        toast.error('Failed to load interview');
        navigate('/');
      } finally {
        if (isActive) {
          setLoading(false);
        }
      }
    };

    loadInterview();

    return () => {
      isActive = false;
      ttsController?.cancel();
    };
  }, [id, navigate, location.state]);

  const resetAnswerFields = () => {
    setTextAnswer('');
    setCode('');
    setCodeEvaluation(null);
    setShowTextFallback(false);
  };

  const handleEndInterview = async () => {
    if (ending) return;
    setEnding(true);
    try {
      await endInterview(id);
      navigate(`/feedback/${id}`);
    } catch (error) {
      toast.error('Failed to generate feedback');
    } finally {
      setEnding(false);
    }
  };

  const processAnswerResult = (result) => {
    if (result.isComplete) {
      const farewellText =
        result.spokenText ||
        'Thank you for completing the interview. I have everything I need and I am preparing your detailed feedback report now.';

      setFarewellMessage(farewellText);
      setCurrentSpeechSegments([farewellText]);
      setInterviewerState(STATE_FAREWELL);

      runSpeechTurn([farewellText], () => {
        handleEndInterview();
      });
      return;
    }

    setInterviewerText(result.response || '');
    setCurrentQuestionNum(result.currentQuestion);
    setCurrentQuestion(result.question);
    resetAnswerFields();

    const nextSpeechSegments = [result.response || '', result.question?.text || ''];
    if (nextSpeechSegments.some((segment) => segment.trim().length > 0)) {
      runSpeechTurn(nextSpeechSegments, () => {
        setInterviewerState(STATE_LISTENING);
      });
    } else {
      setInterviewerState(STATE_LISTENING);
    }
  };

  const createSubmissionMeta = () => ({
    requestId: crypto.randomUUID(),
    expectedCurrentQuestion: currentQuestionNum,
  });

  const submitAndProcess = async (answerText) => {
    if (submitting) return;
    setSubmitting(true);
    setInterviewerState(STATE_THINKING);

    try {
      const { requestId, expectedCurrentQuestion } = createSubmissionMeta();
      const result = await submitTextAnswer(
        id,
        answerText,
        requestId,
        expectedCurrentQuestion
      );
      processAnswerResult(result);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to submit answer');
      setInterviewerState(STATE_LISTENING);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordingComplete = async (audioBlob) => {
    if (submitting) return;
    setSubmitting(true);
    setInterviewerState(STATE_THINKING);

    try {
      const data = await transcribeAudio(audioBlob);
      const answerText =
        data.text && !data.text.startsWith('[')
          ? data.text
          : 'The candidate provided a verbal response.';

      const { requestId, expectedCurrentQuestion } = createSubmissionMeta();
      const result = await submitTextAnswer(
        id,
        answerText,
        requestId,
        expectedCurrentQuestion
      );
      processAnswerResult(result);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to submit answer');
      setInterviewerState(STATE_LISTENING);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitText = () => {
    if (!textAnswer.trim()) {
      toast.error('Please type your answer.');
      return;
    }

    submitAndProcess(textAnswer);
  };

  const handleSubmitCodeValue = async (codeValue) => {
    if (submitting) return;
    if (!codeValue.trim()) {
      toast.error('Please write some code.');
      return;
    }

    setSubmitting(true);
    setInterviewerState(STATE_THINKING);

    try {
      const { requestId, expectedCurrentQuestion } = createSubmissionMeta();
      const result = await submitCode(
        id,
        codeValue,
        codeLanguage,
        requestId,
        expectedCurrentQuestion
      );

      setCodeEvaluation(result.evaluation || null);
      if (result.evaluation?.score !== undefined) {
        toast.success(`Code evaluated: ${result.evaluation.score}/100`);
      }

      processAnswerResult(result);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to evaluate code');
      setInterviewerState(STATE_LISTENING);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitCode = async () => {
    await handleSubmitCodeValue(code);
  };

  if (loading) {
    return (
      <div className="interview-loading-state">
        <div className="spinner-border spinner-border-sm" role="status" />
        <p className="interview-loading-text">Loading interview...</p>
      </div>
    );
  }

  const isCodeQuestion = currentQuestion?.isCodeQuestion;
  const progressPercent = (currentQuestionNum / totalQuestions) * 100;
  const isSpeaking = interviewerState === STATE_SPEAKING;
  const isThinking = interviewerState === STATE_THINKING;
  const isListening = interviewerState === STATE_LISTENING;
  const isFarewell = interviewerState === STATE_FAREWELL;

  return (
    <div className="interview-layout">
      <div className="interview-topbar">
        <div className="topbar-left">
          <span className="topbar-question-label">
            Question {currentQuestionNum} of {totalQuestions}
          </span>
          <div className="topbar-progress-track">
            <div
              className="topbar-progress-fill"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
        <div className="topbar-right">
          {currentQuestionNum >= totalQuestions && isListening && (
            <button
              className={`topbar-end-btn ${ending ? 'topbar-end-btn-disabled' : ''}`}
              onClick={handleEndInterview}
              disabled={ending}
            >
              {ending ? 'Generating Feedback...' : 'End Interview'}
            </button>
          )}
        </div>
      </div>

      <div className="interviewer-panel">
        <div className="interviewer-avatar-block">
          <div className="interviewer-avatar-circle">
            <FaUserTie className="interviewer-avatar-icon" />
          </div>
          <div className="interviewer-avatar-info">
            <span className="interviewer-avatar-name">Natalie</span>
            <span className="interviewer-avatar-role">AI Interviewer</span>
          </div>
        </div>

        <div className="interviewer-status-block">
          {isSpeaking && (
            <span className="status-text status-speaking">Speaking...</span>
          )}
          {isThinking && (
            <div className="status-thinking-row">
              <div className="spinner-border spinner-border-sm" role="status" />
              <span className="status-text status-thinking">Thinking...</span>
            </div>
          )}
          {isListening && (
            <div className="status-listening-row">
              <BsRecordCircleFill className="status-listening-icon" />
              <span className="status-text status-listening">
                Your turn to answer
              </span>
            </div>
          )}
          {isFarewell && (
            <div className="status-farewell-row">
              <div className="spinner-border spinner-border-sm" role="status" />
              <span className="status-text status-farewell">
                Wrapping up...
              </span>
            </div>
          )}
        </div>

        {isFarewell && (
          <div className="interviewer-farewell-block">
            <p className="interviewer-farewell-text">{farewellMessage}</p>
            <div className="spinner-border spinner-border-sm" role="status" />
          </div>
        )}

        {!isFarewell && !isThinking && interviewerText && (
          <div className="interviewer-message-block">
            <p className="interviewer-message-text">{interviewerText}</p>
            {isListening && currentSpeechSegments.length > 0 && (
              <button
                className="interviewer-hear-again-link"
                onClick={() =>
                  runSpeechTurn(currentSpeechSegments, () => {
                    setInterviewerState(STATE_LISTENING);
                  })
                }
              >
                Hear Again
              </button>
            )}
          </div>
        )}

        {!isFarewell && currentQuestion && !isThinking && (
          <div className="interviewer-question-callout">
            <div className="question-callout-header">
              <span className="question-num-badge">Q{currentQuestionNum}</span>
              <span className="question-type-badge">{currentQuestion.type}</span>
              {isCodeQuestion && (
                <span className="question-code-badge">
                  <BsCodeSlash className="question-code-icon" /> Code
                </span>
              )}
            </div>
            <p className="question-callout-text">{currentQuestion.text}</p>
          </div>
        )}
      </div>

      <div className="answer-panel">
        {isListening && (
          <>
            {!isCodeQuestion && (
              <>
                <div className="voice-answer-block">
                  <div className="voice-block-header">
                    <div>
                      <h3 className="voice-block-title">Record Your Answer</h3>
                      <p className="voice-block-desc">
                        Click record, speak your answer (max 5 min), then submit
                      </p>
                    </div>
                  </div>
                  <div className="voice-block-area">
                    {!submitting && (
                      <VoiceRecorder
                        onRecordingComplete={handleRecordingComplete}
                        disabled={submitting}
                      />
                    )}
                    {submitting && (
                      <div className="processing-indicator">
                        <div
                          className="spinner-border spinner-border-sm"
                          role="status"
                        />
                        <p className="processing-text">
                          Processing your answer...
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-fallback-block">
                  <button
                    className="text-fallback-toggle-btn"
                    onClick={() => setShowTextFallback(!showTextFallback)}
                  >
                    <span className="text-fallback-toggle-label">
                      <BsKeyboardFill className="text-fallback-icon" />
                      {showTextFallback
                        ? 'Hide text input'
                        : 'Prefer typing instead?'}
                    </span>
                    <span
                      className={
                        showTextFallback
                          ? 'toggle-arrow-open'
                          : 'toggle-arrow-closed'
                      }
                    >
                      &#9660;
                    </span>
                  </button>
                  {showTextFallback && (
                    <div className="text-answer-block">
                      <textarea
                        className={`text-answer-textarea ${submitting ? 'text-answer-textarea-disabled' : ''}`}
                        placeholder="Type your answer here..."
                        value={textAnswer}
                        onChange={(e) => setTextAnswer(e.target.value)}
                        rows={4}
                        disabled={submitting}
                      />
                      <button
                        className={`submit-text-btn ${submitting || !textAnswer.trim() ? 'submit-text-btn-disabled' : ''}`}
                        onClick={handleSubmitText}
                        disabled={submitting || !textAnswer.trim()}
                      >
                        {submitting ? 'Submitting...' : 'Submit Text Answer'}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {isCodeQuestion && (
              <div className="code-answer-block">
                <div className="code-block-header">
                  <h3 className="code-block-title">
                    <BsCodeSlash className="code-title-icon" />
                    {currentQuestion.codeType === 'fix'
                      ? 'Fix the Code'
                      : currentQuestion.codeType === 'explain'
                      ? 'Explain the Code'
                      : 'Write Your Solution'}
                  </h3>
                  <select
                    value={codeLanguage}
                    onChange={(e) => setCodeLanguage(e.target.value)}
                    className="code-language-select"
                  >
                    <option value="javascript">JavaScript</option>
                    <option value="python">Python</option>
                    <option value="java">Java</option>
                    <option value="cpp">C++</option>
                  </select>
                </div>

                {currentQuestion.codeSnippet && (
                  <div className="code-snippet-box">
                    <h4 className="code-snippet-label">
                      {currentQuestion.codeType === 'fix'
                        ? 'Buggy Code:'
                        : 'Code to Explain:'}
                    </h4>
                    <pre className="code-snippet-pre">
                      {currentQuestion.codeSnippet}
                    </pre>
                  </div>
                )}

                {currentQuestion.codeType !== 'explain' ? (
                  <>
                    <CodeEditor
                      value={
                        code ||
                        (currentQuestion.codeType === 'fix'
                          ? currentQuestion.codeSnippet || ''
                          : '')
                      }
                      onChange={(val) => setCode(val || '')}
                      language={currentQuestion.codeLanguage || codeLanguage}
                    />
                    <button
                      className={`submit-code-btn ${submitting || !code.trim() ? 'submit-code-btn-disabled' : ''}`}
                      onClick={handleSubmitCode}
                      disabled={submitting || !code.trim()}
                    >
                      {submitting
                        ? 'Evaluating...'
                        : currentQuestion.codeType === 'fix'
                        ? 'Submit Fixed Code'
                        : 'Submit Solution'}
                    </button>
                  </>
                ) : (
                  <div className="explain-answer-block">
                    <p className="explain-hint-text">
                      Explain verbally what this code does, or type your
                      explanation below.
                    </p>

                    <div className="voice-block-area">
                      {!submitting && (
                        <VoiceRecorder
                          onRecordingComplete={async (audioBlob) => {
                            setSubmitting(true);
                            setInterviewerState(STATE_THINKING);
                            try {
                              const data = await transcribeAudio(audioBlob);
                              const text =
                                data.text || 'Verbal explanation provided.';
                              setCode(text);
                              await handleSubmitCodeValue(text);
                            } catch (error) {
                              const fallbackText = 'Verbal explanation provided.';
                              setCode(fallbackText);
                              await handleSubmitCodeValue(fallbackText);
                            }
                          }}
                          disabled={submitting}
                        />
                      )}
                      {submitting && (
                        <div className="processing-indicator">
                          <div
                            className="spinner-border spinner-border-sm"
                            role="status"
                          />
                          <p className="processing-text">
                            Processing your explanation...
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="text-fallback-block">
                      <button
                        className="text-fallback-toggle-btn"
                        onClick={() => setShowTextFallback(!showTextFallback)}
                      >
                        <span className="text-fallback-toggle-label">
                          <BsKeyboardFill className="text-fallback-icon" />
                          {showTextFallback
                            ? 'Hide'
                            : 'Prefer typing your explanation?'}
                        </span>
                        <span
                          className={
                            showTextFallback
                              ? 'toggle-arrow-open'
                              : 'toggle-arrow-closed'
                          }
                        >
                          &#9660;
                        </span>
                      </button>
                      {showTextFallback && (
                        <div className="text-answer-block">
                          <textarea
                            className={`text-answer-textarea ${submitting ? 'text-answer-textarea-disabled' : ''}`}
                            placeholder="Type your explanation... What does this code do?"
                            value={code}
                            onChange={(e) => setCode(e.target.value)}
                            rows={4}
                            disabled={submitting}
                          />
                          <button
                            className={`submit-code-btn ${submitting || !code.trim() ? 'submit-code-btn-disabled' : ''}`}
                            onClick={handleSubmitCode}
                            disabled={submitting || !code.trim()}
                          >
                            {submitting
                              ? 'Evaluating...'
                              : 'Submit Explanation'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {codeEvaluation && (
                  <div
                    className={
                      codeEvaluation.isCorrect
                        ? 'code-eval-block code-eval-correct'
                        : 'code-eval-block code-eval-incorrect'
                    }
                  >
                    <div className="code-eval-header">
                      <span className="code-eval-status">
                        {codeEvaluation.isCorrect ? (
                          <>
                            <BsCheckCircleFill className="code-eval-icon-correct" />
                            Correct
                          </>
                        ) : (
                          <>
                            <BsXCircleFill className="code-eval-icon-incorrect" />
                            Needs Improvement
                          </>
                        )}
                      </span>
                      <span className="code-eval-score">
                        Score: {codeEvaluation.score}/100
                      </span>
                    </div>
                    <p className="code-eval-feedback">
                      {codeEvaluation.feedback}
                    </p>
                    {codeEvaluation.suggestions && (
                      <p className="code-eval-suggestions">
                        <strong>Tip:</strong> {codeEvaluation.suggestions}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {isSpeaking && (
          <div className="answer-panel-status">
            <p className="answer-panel-status-text">
              Natalie is speaking... please listen carefully
            </p>
          </div>
        )}
        {isThinking && (
          <div className="answer-panel-status">
            <div className="spinner-border spinner-border-sm" role="status" />
            <p className="answer-panel-status-text">
              Natalie is preparing the next question...
            </p>
          </div>
        )}
        {isFarewell && (
          <div className="answer-panel-status">
            <div className="spinner-border spinner-border-sm" role="status" />
            <p className="answer-panel-status-text">
              Generating your feedback report...
            </p>
          </div>
        )}
      </div>

      <div className="interview-timeline">
        <div className="timeline-dots-row">
          {Array.from({ length: totalQuestions }, (_, i) => {
            const qNum = i + 1;
            const isAnswered = qNum < currentQuestionNum;
            const isCurrent = qNum === currentQuestionNum;
            let dotClass = 'timeline-dot-circle';
            if (isAnswered) dotClass += ' timeline-dot-answered';
            if (isCurrent) dotClass += ' timeline-dot-current';
            return (
              <div key={i} className={dotClass}>
                {isAnswered ? (
                  <BsCheck className="timeline-check-icon" />
                ) : (
                  qNum
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default InterviewPage;
