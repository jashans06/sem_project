import { useEffect, useState } from "react"
import { motion } from "motion/react"
import { getFlashcardSchedule, reviewFlashcard } from "../services/api"

const MotionButton = motion.button

function Flashcards({cards, noteId, initialReviewMode = false}) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [mode, setMode] = useState(initialReviewMode ? "review" : "browse")
  const [schedule, setSchedule] = useState(null)
  const [scheduleLoading, setScheduleLoading] = useState(false)
  const [dueIndexes, setDueIndexes] = useState([])
  const [reviewPosition, setReviewPosition] = useState(0)
  const [againQueue, setAgainQueue] = useState([])
  const [sessionRated, setSessionRated] = useState(0)
  const [saveError, setSaveError] = useState("")
  const [sessionComplete, setSessionComplete] = useState(false)
  const [reviewQueue, setReviewQueue] = useState([])
  const [againQueued, setAgainQueued] = useState([])
  const [ratingSaving, setRatingSaving] = useState(false)
  const card = cards?.[currentIndex]

  const changeCard = (index) => {
    setCurrentIndex(index)
    setFlipped(false)
  }

  const loadSchedule = async () => {
    if (!noteId) return
    setScheduleLoading(true)
    setSaveError("")
    try {
      const result = await getFlashcardSchedule(noteId)
      setSchedule(result)
      const due = (result.cards || [])
        .filter((item) => item.due)
        .map((item) => item.cardIndex)
      setReviewQueue(due)
      setAgainQueued([])
      setReviewPosition(0)
      setSessionRated(0)
      setSessionComplete(due.length === 0)
    } catch (error) {
      console.error("Failed to load flashcard schedule:", error)
      setSaveError("We could not load the review schedule. Browse mode is still available.")
    } finally {
      setScheduleLoading(false)
    }
  }

  useEffect(() => {
    if (mode === "review") loadSchedule()
  }, [mode, noteId])

  useEffect(() => {
    if (mode !== "review" || !flipped || ratingSaving) return
    const handleKeyDown = (event) => {
      if (event.key === "1") rateCard("Again")
      if (event.key === "2") rateCard("Good")
      if (event.key === "3") rateCard("Easy")
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  })

  if (!card) return <p className="text-sm text-gray-500">No flashcards are available.</p>

  const activeCardIndex = reviewQueue[0]
  const activeCard = activeCardIndex !== undefined ? cards?.[activeCardIndex] : null
  const activeSchedule = schedule?.cards?.find((item) => item.cardIndex === activeCardIndex)
  const dueCount = schedule?.dueCardCount ?? 0

  const rateCard = async (rating) => {
    if (activeCardIndex === undefined || ratingSaving) return
    setRatingSaving(true)
    setSaveError("")
    try {
      await reviewFlashcard(noteId, activeCardIndex, rating)
    } catch (error) {
      console.error("Failed to save flashcard rating:", error)
      setSaveError("Rating could not be saved. You can continue this session.")
    }

    setSessionRated((count) => count + 1)
    setReviewQueue((queue) => {
      const remaining = queue.slice(1)
      if (rating === "Again" && !againQueued.includes(activeCardIndex)) {
        setAgainQueued((items) => [...items, activeCardIndex])
        remaining.push(activeCardIndex)
      }
      if (remaining.length === 0) setSessionComplete(true)
      return remaining
    })
    setFlipped(false)
    setRatingSaving(false)
  }

  const intervalLabel = (rating) => {
    const box = activeSchedule?.box || 1
    if (rating === "Again") return "Tomorrow"
    if (rating === "Good") return box >= 5 ? "In 16 days" : `In ${[2, 4, 8, 16][Math.min(box - 1, 3)]} days`
    return box >= 4 ? "In 16 days" : `In ${[4, 8, 16][Math.min(box - 1, 2)]} days`
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setMode("browse")}
          className={`rounded-lg px-4 py-2 text-sm font-medium ${mode === "browse" ? "bg-indigo-600 text-white" : "border text-gray-700"}`}
        >
          Browse all
        </button>
        <button
          type="button"
          disabled={!noteId}
          onClick={() => setMode("review")}
          className={`rounded-lg px-4 py-2 text-sm font-medium ${mode === "review" ? "bg-indigo-600 text-white" : "border text-gray-700"}`}
        >
          Review due ({dueCount})
        </button>
      </div>

      {mode === "review" ? (
        scheduleLoading ? (
          <div className="animate-pulse rounded-xl bg-gray-100 p-8 text-center text-gray-500">Loading review schedule...</div>
        ) : sessionComplete ? (
          <div className="rounded-xl border border-green-200 bg-green-50 p-6 text-center">
            <h3 className="text-xl font-bold text-green-700">All caught up</h3>
            {schedule?.nextDueTime && (
              <p className="mt-2 text-sm text-gray-600">
                Next card due: {new Date(schedule.nextDueTime).toLocaleString()}
              </p>
            )}
            {sessionRated > 0 && <p className="mt-2 text-sm text-gray-600">Session ratings saved: {sessionRated}</p>}
          </div>
        ) : activeCard ? (
          <div className="space-y-4">
            {saveError && <p role="alert" className="text-sm text-red-600">{saveError}</p>}
            <div className="flex justify-between text-sm text-gray-600">
              <span>Review card</span>
              <span>{reviewQueue.length} remaining</span>
            </div>
            <div className="h-56" style={{ perspective: 1000 }}>
              <MotionButton
                type="button"
                onClick={() => setFlipped(!flipped)}
                animate={{ rotateY: flipped ? 180 : 0 }}
                transition={{ duration: 0.45 }}
                style={{ transformStyle: "preserve-3d" }}
                className="relative h-full w-full rounded-2xl border border-indigo-200 bg-indigo-50 p-6 text-center shadow-sm"
              >
                <span className="absolute inset-0 flex flex-col items-center justify-center p-6" style={{ backfaceVisibility: "hidden" }}>
                  <span className="mb-3 text-xs uppercase tracking-wide text-indigo-500">{activeCard.topic}</span>
                  <span className="text-lg font-semibold text-gray-800">{activeCard.front}</span>
                  <span className="mt-4 text-xs text-gray-500">Click to reveal</span>
                </span>
                <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-white p-6 text-gray-800" style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}>
                  {activeCard.back}
                </span>
              </MotionButton>
            </div>
            {flipped && (
              <div className="grid gap-2 sm:grid-cols-3">
                {["Again", "Good", "Easy"].map((rating, index) => (
                  <button
                    type="button"
                    key={rating}
                    disabled={ratingSaving}
                    onClick={() => rateCard(rating)}
                    className="rounded-lg border border-indigo-200 bg-white px-3 py-3 text-sm font-medium text-indigo-700 disabled:opacity-50"
                  >
                    {index + 1}. {rating} — {intervalLabel(rating)}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null
      ) : (
        <>
      <div className="flex justify-between text-sm text-gray-600">
        <span>Card {currentIndex + 1} of {cards.length}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-gray-100">
        <div
          className="h-full bg-indigo-500 transition-all"
          style={{ width: `${((currentIndex + 1) / cards.length) * 100}%` }}
        />
      </div>

      <div className="h-56" style={{ perspective: 1000 }}>
        <MotionButton
          type="button"
          onClick={() => setFlipped(!flipped)}
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={{ duration: 0.45 }}
          style={{ transformStyle: "preserve-3d" }}
          className="relative h-full w-full rounded-2xl border border-indigo-200 bg-indigo-50 p-6 text-center shadow-sm"
        >
          <span
            className="absolute inset-0 flex flex-col items-center justify-center p-6"
            style={{ backfaceVisibility: "hidden" }}
          >
            <span className="mb-3 text-xs uppercase tracking-wide text-indigo-500">
              {card.topic}
            </span>
            <span className="text-lg font-semibold text-gray-800">{card.front}</span>
            <span className="mt-4 text-xs text-gray-500">Click to reveal</span>
          </span>
          <span
            className="absolute inset-0 flex items-center justify-center rounded-2xl bg-white p-6 text-gray-800"
            style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}
          >
            {card.back}
          </span>
        </MotionButton>
      </div>

      <div className="flex flex-wrap justify-between gap-3">
        <button
          type="button"
          disabled={currentIndex === 0}
          onClick={() => changeCard(currentIndex - 1)}
          className="rounded-lg border px-4 py-2 disabled:opacity-40"
        >
          Previous
        </button>
        <button
          type="button"
          disabled={currentIndex === cards.length - 1}
          onClick={() => changeCard(currentIndex + 1)}
          className="rounded-lg border px-4 py-2 disabled:opacity-40"
        >
          Next
        </button>
      </div>
        </>
      )}
    </div>
  )
}

export default Flashcards
