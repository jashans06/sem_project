import mongoose from "mongoose"
import Notes from "../models/notes.model.js"
import UserModel from "../models/user.model.js"
import {
  DEFAULT_NOTE_LANGUAGE,
  normalizeNoteLanguage
} from "../utils/noteLanguages.js"
import { applyLeitnerRating, calculateReadiness } from "../utils/readiness.js"

export const getMyNotes = async (req,res) => {
  try {
    const notes = await Notes.find({user : req.userId}).select("topic classLevel examType language revisionMode includeDiagram includeChart smartStudySections hasSource createdAt").sort({createdAt: -1}).lean()
    if (!notes) {
      return res.status(404).json({
        error: "Notes not found"
      });
    }
    return res.status(200).json(notes.map((note) => ({
      ...note,
      language: normalizeNoteLanguage(note.language)
    })))
  } catch (error) {
    return res.status(500).json({message:`getCurrentUser notes error ${error}`})
  }
}

export const getSingleNotes = async (req,res) => {
  try {
    const notes = await Notes.findOne({
      _id:req.params.id,
      user: req.userId
    })
    if (!notes) {
      return res.status(404).json({
        error: "Notes not found"
      });
    }
    return res.json({
        _id: notes._id,
        content: notes.content,
        topic: notes.topic,
        classLevel: notes.classLevel,
        examType: notes.examType,
        language: normalizeNoteLanguage(notes.language || DEFAULT_NOTE_LANGUAGE),
        createdAt: notes.createdAt,
        hasSource: notes.hasSource,
        extras: notes.extras ?? {}
    })
  } catch (error) {
    return res.status(500).json({message:`getSingle notes error ${error}`})

  }
}

export const getReadiness = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(404).json({ message: "Notes not found" })
  }

  try {
    const note = await Notes.findOne(
      { _id: req.params.id, user: req.userId },
      { content: 1, quizAttempts: 1, topicExplanations: 1 }
    ).lean()
    if (!note) {
      return res.status(404).json({ message: "Notes not found" })
    }

    const result = calculateReadiness(
      note.content,
      Array.isArray(note.quizAttempts) ? note.quizAttempts : [],
      [],
      new Date()
    )
    const explanations = Array.isArray(note.topicExplanations)
      ? [...new Map(note.topicExplanations
        .filter((item) => item && typeof item.topic === "string" && item.topic.trim())
        .map((item) => [item.topic.trim(), item.topic.trim()])
      ).values()]
      : []

    return res.json({
      ...result,
      topics: result.topics.map((topic) => ({ ...topic })),
      weakTopics: result.weakTopics.map((topic) => ({ ...topic })),
      savedExplanations: explanations
    })
  } catch (error) {
    console.error("Readiness calculation failed:", error)
    return res.status(500).json({ message: "Unable to calculate readiness" })
  }
}

export const getFlashcardSchedule = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(404).json({ message: "Notes not found" })
  }
  try {
    const note = await Notes.findOne(
      { _id: req.params.id, user: req.userId },
      { "extras.flashcards": 1, flashcardProgress: 1 }
    ).lean()
    if (!note) return res.status(404).json({ message: "Notes not found" })

    const cards = Array.isArray(note.extras?.flashcards) ? note.extras.flashcards : []
    const progress = Array.isArray(note.flashcardProgress) ? note.flashcardProgress : []
    const now = new Date()
    let nextDueTime = null
    const cardsSchedule = cards.map((card, cardIndex) => {
      const record = progress.find((item) => item.cardIndex === cardIndex)
      if (!record) {
        if (!nextDueTime) nextDueTime = now.toISOString()
        return { cardIndex, box: 1, due: true, dueAt: now.toISOString(), nextDueTime: now.toISOString() }
      }
      const dueAt = record.dueAt ? new Date(record.dueAt) : now
      const validDueAt = Number.isNaN(dueAt.getTime()) ? now : dueAt
      const due = validDueAt.getTime() <= now.getTime()
      if (!due && (!nextDueTime || validDueAt.getTime() < new Date(nextDueTime).getTime())) {
        nextDueTime = validDueAt.toISOString()
      }
      if (due && (!nextDueTime || validDueAt.getTime() < new Date(nextDueTime).getTime())) {
        nextDueTime = now.toISOString()
      }
      return {
        cardIndex,
        box: Math.max(1, Math.min(5, Number.isInteger(record.box) ? record.box : 1)),
        due,
        dueAt: validDueAt.toISOString(),
        nextDueTime: validDueAt.toISOString()
      }
    })
    const dueCards = cardsSchedule.filter((card) => card.due).length
    return res.json({
      cards: cardsSchedule,
      dueCards,
      dueCardCount: dueCards,
      nextDueTime
    })
  } catch (error) {
    console.error("Flashcard schedule failed:", error)
    return res.status(500).json({ message: "Unable to load flashcard schedule" })
  }
}

export const reviewFlashcard = async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(404).json({ message: "Notes not found" })
  }
  const { cardIndex, rating } = req.body ?? {}
  if (!Number.isInteger(cardIndex) || cardIndex < 0 ||
    !["Again", "Good", "Easy"].includes(rating)) {
    return res.status(400).json({ message: "Invalid flashcard review" })
  }

  try {
    const note = await Notes.findOne(
      { _id: req.params.id, user: req.userId },
      { "extras.flashcards": 1, flashcardProgress: 1 }
    )
    if (!note) return res.status(404).json({ message: "Notes not found" })
    const cards = Array.isArray(note.extras?.flashcards) ? note.extras.flashcards : []
    if (cardIndex >= cards.length) {
      return res.status(400).json({ message: "Invalid flashcard index" })
    }

    const existing = Array.isArray(note.flashcardProgress)
      ? note.flashcardProgress.find((item) => item.cardIndex === cardIndex)
      : null
    let box = existing && Number.isInteger(existing.box)
      ? Math.max(1, Math.min(5, existing.box))
      : 1
    let lapseCount = existing && Number.isInteger(existing.lapseCount)
      ? existing.lapseCount
      : 0
    const transition = applyLeitnerRating(box, rating, lapseCount)
    box = transition.box
    lapseCount = transition.lapseCount

    const reviewedAt = new Date()
    const dueAt = new Date(reviewedAt.getTime() + transition.intervalDays * 24 * 60 * 60 * 1000)
    const reviewCount = existing && Number.isInteger(existing.reviewCount)
      ? existing.reviewCount + 1
      : 1
    const record = {
      cardIndex,
      box,
      dueAt,
      lastReviewedAt: reviewedAt,
      reviewCount,
      lapseCount
    }
    const saved = await Notes.findOneAndUpdate(
      { _id: req.params.id, user: req.userId },
      [{
        $set: {
          flashcardProgress: {
            $concatArrays: [
              {
                $filter: {
                  input: { $ifNull: ["$flashcardProgress", []] },
                  as: "item",
                  cond: { $ne: ["$$item.cardIndex", cardIndex] }
                }
              },
              [record]
            ]
          }
        }
      }],
      { new: true }
    )
    if (!saved) return res.status(404).json({ message: "Notes not found" })
    return res.json({ cardIndex, box, dueAt: dueAt.toISOString() })
  } catch (error) {
    console.error("Flashcard review failed:", error)
    return res.status(500).json({ message: "Unable to save flashcard review" })
  }
}

export const getReadinessSummary = async (req, res) => {
  try {
    const notes = await Notes.find(
      { user: req.userId }
    )
      .select("_id topic content quizAttempts")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()

    let readinessTotal = 0
    let notesWithData = 0
    const records = []
    const crossNoteWeak = []

    for (const note of notes) {
      const result = calculateReadiness(
        note.content,
        Array.isArray(note.quizAttempts) ? note.quizAttempts : [],
        [],
        new Date()
      )
      if (!result.noData && typeof result.headlineReadiness === "number") {
        readinessTotal += result.headlineReadiness
        notesWithData += 1
      }

      const weakTopicCount = (result.weakTopics || []).length
      records.push({
        noteId: String(note._id),
        topic: typeof note.topic === "string" ? note.topic : "Untitled note",
        headlineReadiness: result.noData ? "no data" : result.headlineReadiness,
        coverage: result.coverage,
        weakTopicCount
      })

      for (const topic of result.weakTopics || []) {
        crossNoteWeak.push({
          topic: topic.name,
          noteId: String(note._id),
          noteTopic: typeof note.topic === "string" ? note.topic : "Untitled note",
          stars: topic.stars,
          weight: topic.weight,
          status: topic.status,
          priorityGap: Number(topic.priorityGap) || 0
        })
      }
    }

    crossNoteWeak.sort((a, b) =>
      b.priorityGap - a.priorityGap ||
      b.weight - a.weight ||
      String(a.topic).localeCompare(String(b.topic))
    )

    return res.json({
      notes: records,
      averageReadiness: notesWithData
        ? Math.round(readinessTotal / notesWithData)
        : null,
      notesWithData,
      weakTopics: crossNoteWeak.slice(0, 5)
    })
  } catch (error) {
    console.error("Readiness summary failed:", error)
    return res.status(500).json({ message: "Unable to load readiness summary" })
  }
}

export const deleteNote = async (req, res) => {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) {
      return res.status(404).json({ message: "Note not found" })
    }

    const deletedNote = await Notes.findOneAndDelete({
      _id: req.params.id,
      user: req.userId
    })
    if (!deletedNote) {
      return res.status(404).json({ message: "Note not found" })
    }

    await UserModel.updateOne(
      { _id: req.userId },
      { $pull: { notes: deletedNote._id } }
    )

    return res.status(200).json({
      message: "Note deleted successfully",
      deletedId: deletedNote._id
    })
  } catch (error) {
    return res.status(500).json({ message: `deleteNote error ${error}` })
  }
}

export const updateNoteText = async (req, res) => {
  try {
    const notes = req.body?.notes
    if (typeof notes !== "string" || !notes.trim() || notes.length > 20000) {
      return res.status(400).json({
        message: "Notes must be non-empty text of at most 20,000 characters"
      })
    }
    if (!mongoose.isObjectIdOrHexString(req.params.id)) {
      return res.status(404).json({ message: "Note not found" })
    }

    const updatedNote = await Notes.findOneAndUpdate(
      { _id: req.params.id, user: req.userId },
      { $set: { "content.notes": notes } },
      { new: true }
    )
    if (!updatedNote) {
      return res.status(404).json({ message: "Note not found" })
    }

    return res.status(200).json({ notes: updatedNote.content.notes })
  } catch (error) {
    return res.status(500).json({ message: `updateNoteText error ${error}` })
  }
}