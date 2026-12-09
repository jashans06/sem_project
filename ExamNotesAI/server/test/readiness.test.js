import test from "node:test"
import assert from "node:assert/strict"
import {
  READINESS_CONSTANTS,
  normalizeTopic,
  getCanonicalTopics,
  mapTopicToCanonical,
  applyLeitnerRating,
  calculateReadiness
} from "../utils/readiness.js"

const now = new Date("2026-01-20T12:00:00.000Z")
const subTopics = {
  "⭐⭐⭐": ["Database", "Database"],
  "⭐⭐": ["SQL", "Database"],
  "⭐": []
}

test("returns no data and untested topics for empty evidence", () => {
  const result = calculateReadiness({ subTopics }, [], [], now)
  assert.equal(result.noData, true)
  assert.equal(result.headlineReadiness, null)
  assert.equal(result.coverage, 0)
  assert.equal(result.topics.find((topic) => topic.name === "Database").status, "Not tested")
})

test("uses only quiz evidence and three-attempt weighted accuracy", () => {
  const content = { subTopics: { "⭐⭐⭐": ["Database"], "⭐": ["SQL"] } }
  const attempts = [
    { takenAt: "2026-01-20", perTopicResults: [{ topic: "database", correct: 1, total: 1 }] },
    { takenAt: "2026-01-19", perTopicResults: [{ topic: "Database", correct: 0, total: 1 }] },
    { takenAt: "2026-01-18", perTopicResults: [{ topic: "Database", correct: 1, total: 1 }] }
  ]
  const result = calculateReadiness(content, attempts, [], now)
  const database = result.topics.find((topic) => topic.name === "Database")
  assert.equal(database.mastery, 70)
  assert.equal(database.status, "Developing")
})

test("ignores card-only evidence and uses quiz-only when cards also exist", () => {
  const content = {
    subTopics: { "⭐⭐⭐": ["Database"] },
    extras: { flashcards: [{ topic: "Database", front: "A", back: "B" }] }
  }
  const cardOnly = calculateReadiness(content, [], [{
    cardIndex: 0,
    box: 5,
    dueAt: "2026-01-21",
    reviewCount: 2,
    lapseCount: 0
  }], now)
  assert.equal(cardOnly.noData, true)

  const both = calculateReadiness(content, [{
    takenAt: "2026-01-20",
    perTopicResults: [{ topic: "Database", correct: 1, total: 2 }]
  }], [{
    cardIndex: 0,
    box: 3,
    dueAt: "2026-01-21",
    reviewCount: 1,
    lapseCount: 0
  }], now)
  assert.equal(both.topics[0].mastery, 50)
})

test("counts untested topics as zero in headline readiness", () => {
  const content = {
    subTopics: { "⭐⭐⭐": ["Database"], "⭐": ["SQL"] },
    extras: { flashcards: [] }
  }
  const result = calculateReadiness(content, [{
    perTopicResults: [{ topic: "Database", correct: 1, total: 1 }]
  }], [], now)
  assert.equal(result.coverage, 75)
  assert.equal(result.headlineReadiness, 75)
  assert.equal(result.practisedOnlyReadiness, 100)
})

test("caps low-confidence strong topic at Developing", () => {
  const content = { subTopics: { "⭐⭐⭐": ["Database"] } }
  const result = calculateReadiness(content, [{
    perTopicResults: [{ topic: "Database", correct: 1, total: 1 }]
  }], [], now)
  assert.equal(result.topics[0].confidence, "low")
  assert.equal(result.topics[0].status, "Developing")
})

test("legacy attempts provide zero evidence only", () => {
  const content = { subTopics: { "⭐": ["Database"] } }
  const result = calculateReadiness(content, [{
    wrongTopics: ["Database"]
  }], [], now)
  assert.equal(result.topics[0].mastery, 0)
  assert.equal(result.topics[0].status, "Weak")
})

test("merges duplicate topics and keeps the highest star weight", () => {
  const topics = getCanonicalTopics(subTopics)
  assert.equal(topics.length, 2)
  const database = topics.find((topic) => topic.name === "Database")
  assert.equal(database.weight, 3)
})

test("leaves unassigned cards outside topic mastery", () => {
  const content = {
    subTopics: { "⭐": ["Database"], "⭐": ["SQL"] },
    extras: { flashcards: [{ topic: "Unknown card topic", front: "A", back: "B" }] }
  }
  const result = calculateReadiness(content, [], [{
    cardIndex: 0,
    box: 5,
    reviewCount: 1
  }], now)
  assert.equal(result.noData, true)
  assert.equal(result.topics.every((topic) => topic.mastery === null), true)
})

test("does not use overdue card evidence in readiness", () => {
  const content = {
    subTopics: { "⭐": ["Database"] },
    extras: { flashcards: [{ topic: "Database", front: "A", back: "B" }] }
  }
  const result = calculateReadiness(content, [], [{
    cardIndex: 0,
    box: 3,
    dueAt: "2026-01-10T12:00:00.000Z",
    reviewCount: 1
  }], now)
  assert.equal(result.noData, true)
  assert.equal(result.topics[0].mastery, null)
})

test("matches Hindi and Hinglish names after Unicode normalisation", () => {
  assert.equal(normalizeTopic("  डेटा   आधारित  "), "डेटा आधारित")
  const topics = getCanonicalTopics({ "⭐⭐": ["डेटाबेस", "Database Basics"] })
  assert.equal(mapTopicToCanonical("डेटाबेस", topics)?.name, "डेटाबेस")
  assert.equal(mapTopicToCanonical("database   basics", topics)?.name, "Database Basics")
})

test("handles malformed content and empty star groups gracefully", () => {
  for (const content of [null, {}, { subTopics: null }, { subTopics: { "": [] } }]) {
    const result = calculateReadiness(content, [], [], now)
    assert.equal(result.noData, true)
    assert.equal(result.topics.length, 0)
  }
})

test("exposes named constants and threshold bands", () => {
  assert.deepEqual(READINESS_CONSTANTS.LEITNER_INTERVAL_DAYS, [1, 2, 4, 8, 16])
  assert.equal(READINESS_CONSTANTS.WEAK_THRESHOLD, 50)
  assert.equal(READINESS_CONSTANTS.STRONG_THRESHOLD, 80)
})

test("applies Leitner Again, Good and Easy transitions", () => {
  assert.deepEqual(applyLeitnerRating(3, "Again", 1), {
    box: 1,
    lapseCount: 2,
    intervalDays: 1
  })
  assert.equal(applyLeitnerRating(3, "Good").box, 4)
  assert.equal(applyLeitnerRating(4, "Easy").box, 5)
  assert.equal(applyLeitnerRating(5, "Easy").box, 5)
})
