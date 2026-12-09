import Notes from "../models/notes.model.js"
import mongoose from "mongoose"
import {
  generateGeminiResponse,
  GeminiServiceError
} from "../services/gemini.services.js"
import { chargeCredits, refundCredits } from "../utils/credits.js"
import {
  buildFlashcardsPrompt,
  buildQuizPrompt,
  buildModelAnswersPrompt
} from "../utils/extraPrompts.js"
import { getCanonicalTopics, mapTopicToCanonical } from "../utils/readiness.js"
import { getAssessmentProfile } from "../utils/promptBuilder.js"
import {
  DEFAULT_NOTE_LANGUAGE,
  getOutputLanguagePrompt,
  normalizeNoteLanguage
} from "../utils/noteLanguages.js"

const EXTRA_COSTS = {
  flashcards: 0,
  quiz: 5,
  modelAnswers: 0
}

const EXTRA_PROMPTS = {
  flashcards: buildFlashcardsPrompt,
  quiz: buildQuizPrompt,
  modelAnswers: buildModelAnswersPrompt
}

const validateExtra = (type, data, content, context = {}) => {
  if (!Array.isArray(data)) return false

  if (type === "flashcards") {
    return data.length >= 7 && data.length <= 10 &&
      data.every((item) =>
        typeof item.front === "string" &&
        typeof item.back === "string" &&
        typeof item.topic === "string"
      )
  }

  if (type === "quiz") {
    const topics = Object.values(content.subTopics || {}).flat()
    const validShape = data.length === 10 &&
      data.every((item) =>
        typeof item.question === "string" &&
        Array.isArray(item.options) &&
        item.options.length === 4 &&
        item.options.every((option) => typeof option === "string") &&
        Number.isInteger(item.correctIndex) &&
        item.correctIndex >= 0 &&
        item.correctIndex < 4 &&
        typeof item.explanation === "string" &&
        topics.includes(item.topic)
      )
    if (!validShape) return false
    if (Array.isArray(context.focusTopics) && context.focusTopics.length) {
      const focusCount = data.filter((item) =>
        context.focusTopics.includes(item.topic)
      ).length
      return focusCount >= 6
    }
    return true
  }

  const longQuestions = content.questions?.long
  return Array.isArray(longQuestions) &&
    data.length === longQuestions.length &&
    data.every((item, index) => {
      const wordCount = typeof item.answer === "string"
        ? item.answer.trim().split(/\s+/).filter(Boolean).length
        : 0
      return item.question === longQuestions[index] &&
        wordCount >= 150 &&
        wordCount <= 250
    })
}

export const generateNoteExtra = async (req, res) => {
  const { type, newSet = false, focusTopics } = req.body ?? {}
  if (!Object.hasOwn(EXTRA_COSTS, type)) {
    return res.status(400).json({ message: "Invalid extra type" })
  }
  if (typeof newSet !== "boolean") {
    return res.status(400).json({ message: "Invalid quiz set request" })
  }
  if (type !== "quiz" && newSet) {
    return res.status(400).json({ message: "Only quizzes can have additional sets" })
  }
  if (focusTopics !== undefined) {
    if (type !== "quiz" ||
      !Array.isArray(focusTopics) ||
      focusTopics.length < 1 ||
      focusTopics.length > 3 ||
      focusTopics.some((topic) => typeof topic !== "string" || topic.trim().length === 0 || topic.length > 200)) {
      return res.status(400).json({ message: "Invalid focus topics" })
    }
  }

  let chargedUser = null
  try {
    const note = await Notes.findOne({ _id: req.params.id, user: req.userId })
    if (!note) {
      return res.status(404).json({ message: "Notes not found" })
    }

    const quizSets = Array.isArray(note.extras?.quizSets) && note.extras.quizSets.length
      ? note.extras.quizSets
      : note.extras?.quiz
        ? [note.extras.quiz]
        : []

    let canonicalFocusTopics = []
    if (Array.isArray(focusTopics)) {
      const canonicalTopics = getCanonicalTopics(note.content?.subTopics)
      canonicalFocusTopics = focusTopics.map((topic) =>
        mapTopicToCanonical(topic, canonicalTopics)?.name
      ).filter(Boolean)
      if (canonicalFocusTopics.length !== focusTopics.length) {
        return res.status(400).json({ message: "Unknown focus topic" })
      }
      canonicalFocusTopics = [...new Set(canonicalFocusTopics)]
    }

    if (type === "quiz" && quizSets.length && !newSet && canonicalFocusTopics.length === 0) {
      return res.status(200).json({
        data: quizSets[quizSets.length - 1],
        quizSets,
        cached: true
      })
    }

    if (type !== "quiz" && note.extras?.[type]) {
      return res.status(200).json({
        data: note.extras[type],
        cached: true
      })
    }

    if (
      type === "modelAnswers" &&
      !note.content.questions?.long?.length
    ) {
      return res.status(400).json({ message: "No long questions are available for model answers" })
    }

    const cost = type === "quiz"
      ? (quizSets.length === 0
        ? 0
        : newSet && quizSets.length === 1
          ? 0
          : newSet
            ? EXTRA_COSTS.quiz
            : 0)
      : 0
    if (cost > 0) {
      chargedUser = await chargeCredits(req.userId, cost)
      if (!chargedUser) {
        return res.status(403).json({ message: "Insufficient credits" })
      }
    }

    const assessmentContext = {
      classLevel: note.classLevel,
      examType: note.examType,
      language: note.language,
      focusTopics: canonicalFocusTopics
    }
    const assessment = getAssessmentProfile(note.classLevel, note.examType)
    const data = await generateGeminiResponse(
      EXTRA_PROMPTS[type](note.content, assessmentContext),
      { maxOutputTokens: Math.min(12000, Math.max(6000, assessment.outputTokens / 2)) }
    )
    if (!validateExtra(type, data, note.content, assessmentContext)) {
      throw new Error(`Gemini returned invalid ${type} data`)
    }

    let update
    if (type === "quiz") {
      const query = { _id: note._id, user: req.userId }
      const changes = { $push: { "extras.quizSets": data } }

      if (quizSets.length === 0) {
        query["extras.quizSets"] = Array.isArray(note.extras?.quizSets)
          ? { $size: 0 }
          : { $exists: false }
        query["extras.quiz"] = { $exists: false }
        changes.$set = { "extras.quiz": data }
      } else if (!Array.isArray(note.extras?.quizSets) || note.extras.quizSets.length === 0) {
        query["extras.quizSets"] = Array.isArray(note.extras?.quizSets)
          ? { $size: 0 }
          : { $exists: false }
        changes.$set = { "extras.quizSets": [...quizSets, data] }
        delete changes.$push
      } else {
        query["extras.quizSets"] = { $size: quizSets.length }
      }

      update = await Notes.updateOne(query, changes)
    } else {
      update = await Notes.updateOne(
        { _id: note._id, user: req.userId, [`extras.${type}`]: { $exists: false } },
        { $set: { [`extras.${type}`]: data } }
      )
    }

    if (update.matchedCount === 0) {
      const savedNote = await Notes.findOne({ _id: note._id, user: req.userId })
      const savedQuizSets = Array.isArray(savedNote?.extras?.quizSets) && savedNote.extras.quizSets.length
        ? savedNote.extras.quizSets
        : savedNote?.extras?.quiz
          ? [savedNote.extras.quiz]
          : []
      const cachedData = type === "quiz"
        ? savedQuizSets[savedQuizSets.length - 1]
        : savedNote?.extras?.[type]
      if (!cachedData) {
        throw new Error("Unable to save generated extra")
      }
      if (chargedUser) {
        const refundedUser = await refundCredits(req.userId, cost)
        if (!refundedUser) {
          throw new Error("Unable to refund duplicate extra-generation charge")
        }
        chargedUser = null
        return res.status(200).json({
          data: cachedData,
          quizSets: type === "quiz" ? savedQuizSets : undefined,
          creditsLeft: refundedUser.credits,
          cached: true
        })
      }
      return res.status(200).json({
        data: cachedData,
        quizSets: type === "quiz" ? savedQuizSets : undefined,
        cached: true
      })
    }

    return res.status(200).json({
      data,
      ...(type === "quiz" ? { quizSets: [...quizSets, data] } : {}),
      ...(chargedUser ? { creditsLeft: chargedUser.credits } : {})
    })
  } catch (error) {
    if (chargedUser) {
      try {
        const refundedUser = await refundCredits(req.userId, EXTRA_COSTS[type])
        if (!refundedUser) {
          console.error("Failed to refund extra-generation credits: user is not found")
        }
      } catch (refundError) {
        console.error("Failed to refund extra-generation credits:", refundError)
      }
    }
    console.error("Note extra generation failed:", error)
    return res.status(500).json({ message: "Unable to generate study extra" })
  }
}

export const getTopicExplanation = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(404).json({ message: "Notes not found" })
  }
  const topic = typeof req.body?.topic === "string" ? req.body.topic.trim() : ""
  if (!topic || topic.length > 200) {
    return res.status(400).json({ message: "Invalid topic" })
  }

  try {
    const note = await Notes.findOne(
      { _id: req.params.id, user: req.userId },
      { content: 1, language: 1, hasSource: 1, topicExplanations: 1 }
    )
    if (!note) return res.status(404).json({ message: "Notes not found" })

    const canonicalTopics = getCanonicalTopics(note.content?.subTopics)
    const canonical = mapTopicToCanonical(topic, canonicalTopics)
    if (!canonical) return res.status(400).json({ message: "Unknown topic" })
    const canonicalName = canonical.name

    const existing = Array.isArray(note.topicExplanations)
      ? note.topicExplanations.find((item) =>
        typeof item.topic === "string" &&
        item.topic.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase() ===
        canonicalName.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase()
      )
      : null
    if (existing?.explanation) {
      return res.json({ topic: canonicalName, explanation: existing.explanation, saved: true })
    }

    const language = normalizeNoteLanguage(note.language || DEFAULT_NOTE_LANGUAGE)
    const sourceRule = note.hasSource
      ? "Use only facts supported by the saved source material. Do not add outside facts."
      : "Use facts supported by this note's own content."
    const prompt = `
${strictJsonRulesForExtra}
Create a short re-explanation for the topic "${canonicalName}".
${getOutputLanguagePrompt(language)}
- ${sourceRule}
- Explain simply, give one relevant example, and end with a one-line "Remember this" takeaway.
- Write about 120 to 180 words.
- Return JSON with exactly one field: {"text":"string"}
- Do not include markdown fences or text outside the JSON.

NOTE CONTENT:
${JSON.stringify({
  subTopics: note.content?.subTopics,
  notes: note.content?.notes,
  sourceBased: Boolean(note.hasSource)
})}
`
    let text = ""
    for (let attempt = 0; attempt < 2 && !text; attempt += 1) {
      const generated = await generateGeminiResponse(prompt, {
        maxOutputTokens: attempt === 0 ? 3000 : 4000
      })
      const candidate = typeof generated?.text === "string"
        ? generated.text.trim()
        : typeof generated?.explanation === "string"
          ? generated.explanation.trim()
          : ""
      const wordCount = candidate ? candidate.split(/\s+/).filter(Boolean).length : 0
      if (candidate && wordCount >= 40 && wordCount <= 240) {
        text = candidate
      }
    }
    if (!text) throw new Error("Invalid topic explanation")

    const now = new Date()
    const saved = await Notes.findOneAndUpdate(
      {
        _id: req.params.id,
        user: req.userId,
        "topicExplanations.topic": { $ne: canonicalName }
      },
      {
        $push: {
          topicExplanations: {
            topic: canonicalName,
            explanation: text,
            createdAt: now
          }
        }
      },
      { new: true }
    )
    if (!saved) {
      const winner = await Notes.findOne(
        { _id: req.params.id, user: req.userId },
        { topicExplanations: 1 }
      )
      const winnerExplanation = Array.isArray(winner?.topicExplanations)
        ? winner.topicExplanations.find((item) => item.topic === canonicalName)
        : null
      if (winnerExplanation?.explanation) {
        return res.json({
          topic: canonicalName,
          explanation: winnerExplanation.explanation,
          saved: true
        })
      }
      throw new Error("Unable to save topic explanation")
    }

    return res.json({
      topic: canonicalName,
      explanation: text,
      saved: true
    })
  } catch (error) {
    console.error("Topic explanation failed:", error)
    if (error instanceof GeminiServiceError && error.status === 503) {
      return res.status(503).json({
        message: "The AI service is temporarily busy. Please try again."
      })
    }
    return res.status(500).json({ message: "Unable to generate topic explanation" })
  }
}

const strictJsonRulesForExtra = `
You are a STRICT JSON generator.
Return only valid JSON. Use double quotes for keys and strings.
Do not include markdown fences, comments, or trailing commas.
`

export const saveQuizAttempt = async (req, res) => {
  const { score, total, wrongTopics, perTopicResults } = req.body ?? {}
  if (
    !Number.isInteger(score) ||
    !Number.isInteger(total) ||
    total < 1 ||
    total > 100 ||
    score < 0 ||
    score > total ||
    !Array.isArray(wrongTopics) ||
    !wrongTopics.every((topic) => typeof topic === "string" && topic.trim().length > 0 && topic.length <= 200)
  ) {
    return res.status(400).json({ message: "Invalid quiz attempt" })
  }

  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ message: "Notes not found" })
    }
    const existingNote = await Notes.findOne(
      { _id: req.params.id, user: req.userId },
      { content: 1 }
    )
    if (!existingNote) {
      return res.status(404).json({ message: "Notes not found" })
    }

    let storedPerTopicResults
    if (perTopicResults !== undefined) {
      if (!Array.isArray(perTopicResults) || perTopicResults.length === 0 ||
        perTopicResults.length > 100) {
        return res.status(400).json({ message: "Invalid quiz attempt" })
      }
      const seen = new Set()
      let correctTotal = 0
      let questionTotal = 0
      storedPerTopicResults = []
      for (const item of perTopicResults) {
        if (!item || typeof item !== "object" ||
          typeof item.topic !== "string" ||
          item.topic.trim().length === 0 ||
          item.topic.length > 200 ||
          !Number.isInteger(item.correct) ||
          !Number.isInteger(item.total) ||
          item.correct < 0 ||
          item.total < 1 ||
          item.correct > item.total ||
          item.total > 100) {
          return res.status(400).json({ message: "Invalid quiz attempt" })
        }
        correctTotal += item.correct
        questionTotal += item.total
        if (questionTotal > total || correctTotal > score) {
          return res.status(400).json({ message: "Invalid quiz attempt" })
        }
        const canonicalTopics = getCanonicalTopics(existingNote.content?.subTopics)
        const canonical = mapTopicToCanonical(item.topic, canonicalTopics)
        const mappedTopic = canonical?.name || item.topic.trim()
        const normalized = mappedTopic.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase()
        if (!seen.has(normalized)) {
          seen.add(normalized)
          storedPerTopicResults.push({
            topic: mappedTopic,
            correct: item.correct,
            total: item.total
          })
        } else {
          const previous = storedPerTopicResults.find((entry) =>
            entry.topic.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase() === normalized
          )
          if (previous) {
            previous.correct += item.correct
            previous.total += item.total
          }
        }
      }
      if (questionTotal !== total || correctTotal !== score) {
        return res.status(400).json({ message: "Invalid quiz attempt" })
      }
    }

    const attempt = {
      score,
      total,
      wrongTopics: [...new Set(wrongTopics.map((topic) => {
        const canonical = mapTopicToCanonical(
          topic.trim(),
          getCanonicalTopics(existingNote.content?.subTopics)
        )
        return canonical?.name || topic.trim()
      }).filter(Boolean))].slice(0, 100),
      takenAt: new Date()
    }
    if (storedPerTopicResults !== undefined) {
      attempt.perTopicResults = storedPerTopicResults
    }

    const note = await Notes.findOneAndUpdate(
      { _id: req.params.id, user: req.userId },
      {
        $push: {
          quizAttempts: attempt
        }
      },
      { new: true }
    )
    if (!note) {
      return res.status(404).json({ message: "Notes not found" })
    }
    return res.status(200).json({ message: "Quiz attempt saved" })
  } catch (error) {
    console.error("Quiz attempt save failed:", error)
    return res.status(500).json({ message: "Unable to save quiz attempt" })
  }
}
