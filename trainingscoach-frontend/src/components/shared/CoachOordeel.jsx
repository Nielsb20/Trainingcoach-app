import { useState } from "react";
import { Loader2, MessageCircle, RefreshCw } from "lucide-react";

/**
 * Wat de coach van één training vindt, voor cardio en kracht.
 *
 * @param vraag (force) => Promise met het oordeel; zonder force komt het uit de opslag
 */
export default function CoachOordeel({ bewaard, vraag, uitleg }) {
  const [feedback, setFeedback] = useState(bewaard);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState("");

  async function vraagOordeel(force) {
    setBezig(true);
    setFout("");
    try {
      setFeedback(await vraag(force));
    } catch (e) {
      setFout(e.message);
    } finally {
      setBezig(false);
    }
  }

  return (
    <>
      <h3 className="tc-section-title">Wat vindt de coach ervan?</h3>
      {fout && <div className="tc-error"><span>{fout}</span></div>}

      {!feedback ? (
        <div className="tc-card">
          <p className="tc-import-help">{uitleg}</p>
          <div className="tc-actionbar">
            <button className="tc-btn tc-btn-strength" onClick={() => vraagOordeel(false)} disabled={bezig}>
              {bezig ? <Loader2 className="spin" size={15} /> : <MessageCircle size={15} />}
              {bezig ? "Bezig…" : "Vraag beoordeling"}
            </button>
          </div>
        </div>
      ) : (
        <div className="tc-card">
          {feedback.analyse && <p className="tc-feedback-text">{feedback.analyse}</p>}
          {feedback.rawFeedback && <p className="tc-feedback-text">{feedback.rawFeedback}</p>}
          {feedback.tips && feedback.tips.length > 0 && (
            <ul className="tc-feedback-list">
              {feedback.tips.map((t, i) => <li key={i}>{t}</li>)}
            </ul>
          )}
          <div className="tc-actionbar">
            <button className="tc-btn tc-btn-ghost tc-btn-sm" onClick={() => vraagOordeel(true)} disabled={bezig}>
              {bezig ? <Loader2 className="spin" size={13} /> : <RefreshCw size={13} />} Opnieuw beoordelen
            </button>
          </div>
        </div>
      )}
    </>
  );
}
