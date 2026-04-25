import getScoreColor from '../../constants/scoreColors.js';
import './index.css';

function ScoreCard({ label, score, comment, maxScore = 100 }) {
  const normalizedScore = maxScore === 100 ? score * 10 : score;
  const color = getScoreColor(normalizedScore);
  const fillPercent = Math.max(0, Math.min(100, (score / maxScore) * 100));

  return (
    <div className="score-card">
      <div className="score-card-header">
        <span className="score-card-label">{label}</span>
        <span className="score-card-value" style={{ color }}>
          {score}/{maxScore}
        </span>
      </div>
      <div className="score-bar-track">
        <div
          className="score-bar-fill"
          style={{ width: `${fillPercent}%`, backgroundColor: color }}
        />
      </div>
      {comment && <p className="score-card-comment">{comment}</p>}
    </div>
  );
}

export default ScoreCard;
