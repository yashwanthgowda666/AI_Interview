import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
// We import endInterview here because feedback regeneration uses the same
// backend endpoint that creates the final report. Without this, the page could
// only display the saved fallback report and had no way to request a real one later.
import { getInterview, endInterview } from '../../services/interviewService.js';
import ScoreCard from '../../components/ScoreCard';
import getScoreColor from '../../constants/scoreColors.js';
import {
  BsCheckCircleFill,
  BsArrowUpRight,
  BsJournalText,
  BsArrowRepeat,
} from 'react-icons/bs';
import toast from 'react-hot-toast';
import './index.css';

function FeedbackPage() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [interview, setInterview] = useState(null);
  const [loading, setLoading] = useState(true);
  // This loading flag is separate from the page-level loading state because
  // retrying feedback happens after the page is already visible.
  // Without a dedicated flag, users could double-click retry and send duplicate requests.
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const loadFeedback = async () => {
      try {
        const data = await getInterview(id);

        if (!data.feedback) {
          toast.error('No feedback available for this interview.');
          navigate('/');
          return;
        }

        setInterview(data);
      } catch (error) {
        toast.error('Failed to load feedback');
        navigate('/');
      } finally {
        setLoading(false);
      }
    };

    loadFeedback();
  }, [id, navigate]);

  const handleRetryAIFeedback = async () => {
    setRetrying(true);
    try {
      // Retry flow:
      // user clicks retry -> frontend calls endInterview again
      // -> backend tries Gemini one more time
      // -> state updates with either real feedback or a fresh fallback.
      // This works because the backend now knows not to permanently cache fallback reports.
      const data = await endInterview(id);
      setInterview((prev) => ({
        ...prev,
        feedback: data.feedback,
        overallScore: data.overallScore,
      }));

      if (data.feedback?.isFallback) {
        // If Gemini still cannot answer, we keep the page stable and tell the user
        // the retry worked technically but AI quota is still unavailable.
        toast.error('AI quota is still unavailable. Please retry later.');
      } else {
        // When this branch runs, the old fallback report has been replaced with
        // a real AI-generated one in both local state and the database.
        toast.success('Real AI feedback generated successfully.');
      }
    } catch (error) {
      toast.error('Failed to regenerate feedback');
    } finally {
      setRetrying(false);
    }
  };

  if (loading) {
    return (
      <div className="feedback-loading-state">
        <div className="spinner-border spinner-border-sm" role="status" />
        <p className="feedback-loading-text">Loading feedback...</p>
      </div>
    );
  }

  if (!interview || !interview.feedback) return null;

  const { feedback, role, overallScore } = interview;
  const { categoryScores, strengths, areasOfImprovement, finalAssessment } =
    feedback;

  return (
    <div className="feedback-page">
      <div className="feedback-container">
        <div className="feedback-header">
          <h1 className="feedback-heading">Interview Feedback</h1>
          <p className="feedback-role-text">{role}</p>
          <p className="feedback-date-text">
            {new Date(interview.createdAt).toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
        </div>

        <div className="feedback-overall-section">
          <div
            className="feedback-score-circle"
            style={{ borderColor: getScoreColor(overallScore) }}
          >
            <span
              className="feedback-score-number"
              style={{ color: getScoreColor(overallScore) }}
            >
              {overallScore}
            </span>
            <span className="feedback-score-label">/100</span>
          </div>
          <h2 className="feedback-overall-title">Overall Score</h2>
        </div>

        {feedback.isFallback && (
          <div className="feedback-callout feedback-callout-warning">
            <div className="feedback-callout-header">
              <BsArrowRepeat className="feedback-callout-icon-warning" />
              <h2 className="feedback-callout-heading">Fallback Feedback</h2>
            </div>
            <p className="feedback-assessment-text">
              This report was generated in fallback mode because the AI quota was unavailable.
              Retry once quota is restored to replace it with real AI feedback.
            </p>
            <button
              className="feedback-btn-primary"
              onClick={handleRetryAIFeedback}
              disabled={retrying}
            >
              <BsArrowRepeat className="feedback-btn-icon" />
              {retrying ? 'Retrying...' : 'Retry Real AI Feedback'}
            </button>
          </div>
        )}

        <div className="feedback-categories-section">
          <h2 className="feedback-section-heading">Category Breakdown</h2>
          <div className="feedback-scores-grid">
            {categoryScores && (
              <>
                <ScoreCard
                  label="Communication Skills"
                  score={categoryScores.communicationSkills?.score || 0}
                  comment={categoryScores.communicationSkills?.comment}
                />
                <ScoreCard
                  label="Technical Knowledge"
                  score={categoryScores.technicalKnowledge?.score || 0}
                  comment={categoryScores.technicalKnowledge?.comment}
                />
                <ScoreCard
                  label="Problem Solving"
                  score={categoryScores.problemSolving?.score || 0}
                  comment={categoryScores.problemSolving?.comment}
                />
                <ScoreCard
                  label="Code Quality"
                  score={categoryScores.codeQuality?.score || 0}
                  comment={categoryScores.codeQuality?.comment}
                />
                <ScoreCard
                  label="Confidence"
                  score={categoryScores.confidence?.score || 0}
                  comment={categoryScores.confidence?.comment}
                />
              </>
            )}
          </div>
        </div>

        {strengths && strengths.length > 0 && (
          <div className="feedback-callout feedback-callout-success">
            <div className="feedback-callout-header">
              <BsCheckCircleFill className="feedback-callout-icon-success" />
              <h2 className="feedback-callout-heading">Strengths</h2>
            </div>
            <ul className="feedback-callout-list">
              {strengths.map((item, index) => (
                <li key={index} className="feedback-callout-list-item">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}

        {areasOfImprovement && areasOfImprovement.length > 0 && (
          <div className="feedback-callout feedback-callout-warning">
            <div className="feedback-callout-header">
              <BsArrowUpRight className="feedback-callout-icon-warning" />
              <h2 className="feedback-callout-heading">
                Areas for Improvement
              </h2>
            </div>
            <ul className="feedback-callout-list">
              {areasOfImprovement.map((item, index) => (
                <li key={index} className="feedback-callout-list-item">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}

        {finalAssessment && (
          <div className="feedback-callout feedback-callout-blue">
            <div className="feedback-callout-header">
              <BsJournalText className="feedback-callout-icon-blue" />
              <h2 className="feedback-callout-heading">Final Assessment</h2>
            </div>
            <p className="feedback-assessment-text">{finalAssessment}</p>
          </div>
        )}

        <div className="feedback-actions-row">
          <button
            className="feedback-btn-primary"
            onClick={() => navigate('/setup')}
          >
            <BsArrowRepeat className="feedback-btn-icon" />
            Retake Interview
          </button>
          <button
            className="feedback-btn-outline"
            onClick={() => navigate('/')}
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}

export default FeedbackPage;
