import test from "node:test"
import assert from "node:assert/strict"
import { getAssessmentProfile } from "../utils/promptBuilder.js"
import {
  buildFlashcardsPrompt,
  buildQuizPrompt
} from "../utils/extraPrompts.js"

const content = {
  subTopics: { "⭐⭐⭐": ["Database Normalization"] },
  notes: "Normalization reduces redundancy.",
  questions: { short: [], long: [] }
}

test("uses a more advanced quiz and flashcard profile for post graduation", () => {
  const profile = getAssessmentProfile("Post Graduation", "GATE")
  assert.equal(profile.levelName, "advanced postgraduate")
  assert.match(profile.quizMix, /synthesis|evaluation/)

  const quizPrompt = buildQuizPrompt(content, {
    classLevel: "Post Graduation",
    examType: "GATE",
    language: "English"
  })
  assert.match(quizPrompt, /advanced postgraduate/)
  assert.match(quizPrompt, /comparative, analytical/)

  const cardPrompt = buildFlashcardsPrompt(content, {
    classLevel: "Post Graduation",
    examType: "GATE",
    language: "English"
  })
  assert.match(cardPrompt, /9 to 10/)
})

test("uses a foundation assessment profile for lower or unspecified levels", () => {
  const profile = getAssessmentProfile("", "General")
  assert.equal(profile.levelName, "foundation or general")

  const quizPrompt = buildQuizPrompt(content, {
    classLevel: "",
    examType: "General",
    language: "Hindi"
  })
  assert.match(quizPrompt, /foundation or general/)
  assert.match(quizPrompt, /Devanagari/)

  const cardPrompt = buildFlashcardsPrompt(content, {
    classLevel: "Class 6",
    examType: "CBSE",
    language: "Hinglish"
  })
  assert.match(cardPrompt, /7 to 8/)
  assert.match(cardPrompt, /Roman/)
})
