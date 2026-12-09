import { useEffect, useState } from "react"
import ReactMarkdown from "react-markdown"
import { getNoteReadiness, getTopicExplanation } from "../services/api"

function ReadinessPanel({ noteId, onSwitchTab, onTargetedQuiz }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(Boolean(noteId))
  const [error, setError] = useState("")
  const [explanations, setExplanations] = useState({})
  const [explanationLoading, setExplanationLoading] = useState("")
  const [explanationError, setExplanationError] = useState("")

  useEffect(() => {
    if (!noteId) {
      setLoading(false)
      setError("Readiness is unavailable until this note is saved.")
      return
    }
    let active = true
    setLoading(true)
    setError("")
    getNoteReadiness(noteId)
      .then((result) => {
        if (active) setData(result)
      })
      .catch(() => {
        if (active) setError("We could not load readiness right now.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [noteId])

  if (loading) {
    return (
      <div className="animate-pulse space-y-4" aria-label="Loading readiness">
        <div className="h-32 rounded-xl bg-gray-200" />
        <div className="h-16 rounded-xl bg-gray-200" />
        <div className="h-16 rounded-xl bg-gray-200" />
      </div>
    )
  }
  if (error) {
    return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">{error}</p>
  }
  if (!data) return null

  const headline = data.noData ? null : data.headlineReadiness
  const orderedTopics = [...(Array.isArray(data.topics) ? data.topics : [])]
    .sort((a, b) => (b.weight || 0) - (a.weight || 0) ||
      String(a.name).localeCompare(String(b.name)))
  const weakTopics = (Array.isArray(data.weakTopics) ? data.weakTopics : []).slice(0, 5)

  const explainTopic = async (topic) => {
    if (!noteId || explanationLoading) return
    setExplanationLoading(topic)
    setExplanationError("")
    try {
      const result = await getTopicExplanation(noteId, topic)
      setExplanations((current) => ({
        ...current,
        [topic]: { text: result.explanation, saved: Boolean(result.saved) }
      }))
    } catch (requestError) {
      setExplanationError(requestError.response?.data?.message || "Unable to explain this topic.")
    } finally {
      setExplanationLoading("")
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-5">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <div
            className="flex h-28 w-28 shrink-0 items-center justify-center rounded-full"
            style={{
              background: headline === null
                ? "conic-gradient(#d1d5db 0deg, #d1d5db 360deg)"
                : `conic-gradient(#4f46e5 ${headline * 3.6}deg, #e5e7eb 0deg)`
            }}
            role="img"
            aria-label={headline === null ? "No practice readiness data" : `${headline} percent readiness`}
          >
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-center">
              <span className="text-xl font-bold text-indigo-700">
                {headline === null ? "N/A" : `${headline}%`}
              </span>
            </div>
          </div>
          <div>
            <h2 className="text-2xl font-bold text-indigo-700">Exam Readiness</h2>
            {data.noData ? (
              <p className="mt-2 text-gray-700">No practice data is available yet.</p>
            ) : (
              <>
                <p className="mt-2 text-gray-700">
                  Based on {data.evidenceCounts.testedTopics} of {data.evidenceCounts.totalTopics} topics
                  ({data.coverage}% of exam weight)
                </p>
                {data.practisedOnlyReadiness !== null && (
                  <p className="mt-1 text-sm text-gray-600">
                    Practised-only readiness: {data.practisedOnlyReadiness}%
                  </p>
                )}
              </>
            )}
            <p className="mt-2 text-xs text-gray-500">
              This is an estimate of current practice, not a prediction of exam marks.
            </p>
          </div>
        </div>
      </section>

      {weakTopics.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold text-gray-800">Weak topics</h3>
          {explanationError && <p role="alert" className="text-sm text-red-600">{explanationError}</p>}
          {weakTopics.map((topic) => (
            <article key={topic.name} className="rounded-xl border border-amber-200 bg-amber-50/40 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="mr-2 rounded bg-amber-100 px-2 py-1 text-sm font-semibold text-amber-800">
                    {topic.stars || "⭐"}
                  </span>
                  <span className="font-medium text-gray-800">{topic.name}</span>
                  <span className="ml-2 rounded-full border border-amber-300 px-2 py-1 text-xs text-amber-800">
                    {topic.status}
                  </span>
                </div>
              </div>
              <p className="mt-2 text-sm text-gray-600">
                {topic.quizEvidenceSummary}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={explanationLoading === topic.name}
                  onClick={() => explainTopic(topic.name)}
                  className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
                >
                  {explanationLoading === topic.name
                    ? "Explaining..."
                    : explanations[topic.name]
                      ? "Explain again (Saved)"
                      : (Array.isArray(data.savedExplanations) && data.savedExplanations.includes(topic.name)
                        ? "Explain again (Saved)"
                        : "Explain again")}
                </button>
              </div>
              {explanations[topic.name] && (
                <div className="mt-3 rounded-lg border border-gray-200 bg-white p-4">
                  {explanations[topic.name].saved && (
                    <p className="mb-2 text-xs font-semibold text-green-700">Saved</p>
                  )}
                  <ReactMarkdown>{explanations[topic.name].text}</ReactMarkdown>
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      {data.noData ? (
        <section className="rounded-xl border border-dashed border-indigo-200 bg-white p-6 text-center">
          <h3 className="font-semibold text-gray-800">Build your practice score</h3>
          <p className="mt-2 text-sm text-gray-600">
            Take a quiz to start measuring readiness for this note.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => onSwitchTab("quiz")} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">
              Open Quiz
            </button>
          </div>
        </section>
      ) : null}

      {orderedTopics.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold text-gray-800">Topics</h3>
          {orderedTopics.map((topic) => (
            <article key={topic.name} className="rounded-xl border border-gray-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="mr-2 rounded bg-indigo-100 px-2 py-1 text-sm font-semibold text-indigo-700">
                    {topic.stars || "⭐"}
                  </span>
                  <span className="font-medium text-gray-800">{topic.name}</span>
                </div>
                <span className="rounded-full border border-gray-300 px-3 py-1 text-xs font-semibold text-gray-700">
                  {topic.status}{topic.status !== "Not tested" ? ` · ${topic.confidence} confidence` : ""}
                </span>
              </div>
              {topic.mastery === null ? (
                <p className="mt-3 text-sm text-gray-500">Mastery: not tested</p>
              ) : (
                <div className="mt-3">
                  <div className="mb-1 flex justify-between text-xs text-gray-600">
                    <span>Mastery</span>
                    <span>{topic.mastery}%</span>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-gray-100"
                    role="progressbar"
                    aria-label={`${topic.name} mastery`}
                    aria-valuemin="0"
                    aria-valuemax="100"
                    aria-valuenow={topic.mastery}
                  >
                    <div className="h-full bg-indigo-500" style={{ width: `${topic.mastery}%` }} />
                  </div>
                </div>
              )}
              <p className="mt-3 text-sm text-gray-600">
                {topic.quizEvidenceSummary}
              </p>
            </article>
          ))}
        </section>
      )}
    </div>
  )
}

export default ReadinessPanel
