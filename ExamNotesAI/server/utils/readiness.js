export const READINESS_CONSTANTS = {
  QUIZ_RECENT_ATTEMPT_WEIGHTS: [0.5, 0.3, 0.2],
  WEAK_THRESHOLD: 50,
  STRONG_THRESHOLD: 80,
  LEITNER_INTERVAL_DAYS: [1, 2, 4, 8, 16]
}

export function applyLeitnerRating(box, rating, lapseCount = 0) {
  let currentBox = Number.isInteger(box) ? Math.max(1, Math.min(5, box)) : 1
  let lapses = Number.isInteger(lapseCount) ? lapseCount : 0
  if (rating === "Again") {
    currentBox = 1
    lapses += 1
  } else if (rating === "Good") {
    currentBox = Math.min(5, currentBox + 1)
  } else if (rating === "Easy") {
    currentBox = Math.min(5, currentBox + 2)
  } else {
    throw new Error("Invalid Leitner rating")
  }
  return {
    box: currentBox,
    lapseCount: lapses,
    intervalDays: READINESS_CONSTANTS.LEITNER_INTERVAL_DAYS[currentBox - 1]
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

export function normalizeTopic(value) {
  if (typeof value !== "string") return ""
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase()
}

export function getStarWeight(groupKey) {
  if (typeof groupKey !== "string") return 1
  const stars = (groupKey.match(/★|⭐/gu) || []).length
  return stars >= 1 ? stars : 1
}

export function getCanonicalTopics(subTopics) {
  const topics = []
  const byName = new Map()
  if (!subTopics || typeof subTopics !== "object" || Array.isArray(subTopics)) return topics

  for (const [groupKey, names] of Object.entries(subTopics)) {
    if (!Array.isArray(names)) continue
    const weight = getStarWeight(groupKey)
    for (const name of names) {
      if (typeof name !== "string") continue
      const normalized = normalizeTopic(name)
      if (!normalized) continue
      const existing = byName.get(normalized)
      if (existing) {
        existing.weight = Math.max(existing.weight, weight)
      } else {
        const topic = { name: name.trim(), weight, stars: "⭐".repeat(weight) }
        byName.set(normalized, topic)
        topics.push(topic)
      }
    }
  }
  return topics
}

export function mapTopicToCanonical(topicName, canonicalTopics) {
  const normalized = normalizeTopic(topicName)
  if (!normalized) return null
  const exact = canonicalTopics.find((topic) => normalizeTopic(topic.name) === normalized)
  if (exact) return exact

  const contains = canonicalTopics.filter((topic) => {
    const candidate = normalizeTopic(topic.name)
    return candidate && (candidate.includes(normalized) || normalized.includes(candidate))
  })
  if (contains.length === 1) return contains[0]
  return null
}

function getQuizEvidence(topic, attempts, canonicalTopics) {
  if (!Array.isArray(attempts) || !attempts.length) {
    return { exists: false, accuracy: null, asked: 0, correct: 0 }
  }

  const evidence = attempts
    .slice()
    .sort((a, b) => {
      const aTime = a?.takenAt ? new Date(a.takenAt).getTime() : 0
      const bTime = b?.takenAt ? new Date(b.takenAt).getTime() : 0
      return bTime - aTime
    })
    .filter((attempt) => attempt && typeof attempt === "object")
    .map((attempt) => {
      if (Array.isArray(attempt.perTopicResults)) {
        const result = attempt.perTopicResults.find((item) =>
          item && mapTopicToCanonical(item.topic, canonicalTopics)?.name === topic.name
        )
        if (result && Number.isInteger(result.correct) && Number.isInteger(result.total) && result.total > 0) {
          return { correct: result.correct, total: result.total }
        }
      }
      if (Array.isArray(attempt.wrongTopics) &&
        attempt.wrongTopics.some((name) => mapTopicToCanonical(name, canonicalTopics)?.name === topic.name)) {
        return { correct: 0, total: 1 }
      }
      return null
    })
    .filter(Boolean)
    .slice(0, 3)

  if (!evidence.length) return { exists: false, accuracy: null, asked: 0, correct: 0 }

  const weights = READINESS_CONSTANTS.QUIZ_RECENT_ATTEMPT_WEIGHTS
  const activeWeights = weights.slice(0, evidence.length)
  const weightTotal = activeWeights.reduce((sum, weight) => sum + weight, 0)
  const accuracy = activeWeights.reduce((sum, weight, index) =>
    sum + weight * (evidence[index].correct / evidence[index].total), 0
  ) / weightTotal

  return {
    exists: true,
    accuracy,
    asked: evidence.reduce((sum, item) => sum + item.total, 0),
    correct: evidence.reduce((sum, item) => sum + item.correct, 0)
  }
}

export function calculateReadiness(content, attempts, flashcardProgress, now = new Date()) {
  const malformed = !content || typeof content !== "object" || Array.isArray(content)
  const subTopics = malformed ? null : content.subTopics
  const canonicalTopics = getCanonicalTopics(subTopics)
  const effectiveNow = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()

  const topics = canonicalTopics.map((topic) => {
    const quiz = getQuizEvidence(topic, attempts, canonicalTopics)
    const mastery = quiz.exists ? quiz.accuracy : null

    const quizQuestionCount = quiz.asked
    const confidence = quizQuestionCount < 2 ? "low" : "normal"
    let status = "Not tested"
    if (mastery !== null) {
      const percent = mastery * 100
      if (percent < READINESS_CONSTANTS.WEAK_THRESHOLD) status = "Weak"
      else if (percent < READINESS_CONSTANTS.STRONG_THRESHOLD) status = "Developing"
      else status = confidence === "low" ? "Developing" : "Strong"
    }
    if (mastery !== null && confidence === "low" && status === "Strong") status = "Developing"

    return {
      name: topic.name,
      stars: topic.stars,
      weight: topic.weight,
      status,
      mastery: mastery === null ? null : Math.round(mastery * 10000) / 100,
      confidence,
      quizEvidenceSummary: quiz.exists
        ? `${quiz.correct}/${quiz.asked} recent quiz answers`
        : "No quiz evidence"
    }
  })

  const tested = topics.filter((topic) => topic.mastery !== null)
  const totalWeight = topics.reduce((sum, topic) => sum + topic.weight, 0)
  const testedWeight = tested.reduce((sum, topic) => sum + topic.weight, 0)
  const headline = testedWeight === 0 && topics.every((topic) => topic.mastery === null)
    ? null
    : totalWeight
      ? topics.reduce((sum, topic) => sum + ((topic.mastery ?? 0) / 100) * topic.weight, 0) / totalWeight
      : null
  const practisedOnly = testedWeight
    ? tested.reduce((sum, topic) => sum + (topic.mastery / 100) * topic.weight, 0) / testedWeight
    : null
  const coverage = totalWeight ? testedWeight / totalWeight : 0

  const weak = topics
    .filter((topic) => topic.mastery !== null && topic.status === "Weak")
    .map((topic) => ({
      ...topic,
      priorityGap: topic.weight * (1 - ((topic.mastery ?? 0) / 100))
    }))
    .sort((a, b) => b.priorityGap - a.priorityGap || b.weight - a.weight ||
      normalizeTopic(a.name).localeCompare(normalizeTopic(b.name)))

  return {
    headlineReadiness: headline === null ? null : Math.round(headline * 100),
    practisedOnlyReadiness: practisedOnly === null ? null : Math.round(practisedOnly * 100),
    coverage: Math.round(coverage * 100),
    evidenceCounts: {
      totalTopics: topics.length,
      testedTopics: tested.length,
      quizAttempts: Array.isArray(attempts) ? attempts.length : 0
    },
    noData: headline === null,
    topics,
    weakTopics: weak
  }
}
