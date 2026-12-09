import express from "express"
import isAuth from "../middleware/isAuth.js";
import { generateNotes } from "../controllers/generate.controller.js";
import {
  deleteNote,
  getMyNotes,
  getSingleNotes,
  getReadiness,
  getReadinessSummary,
  reviewFlashcard,
  getFlashcardSchedule,
  updateNoteText
} from "../controllers/notes.controller.js";
import {
  generateNoteExtra,
  getTopicExplanation,
  saveQuizAttempt
} from "../controllers/extras.controller.js";

const notesRouter = express.Router()

notesRouter.post("/generate-notes", isAuth, generateNotes);
notesRouter.get("/getnotes", isAuth, getMyNotes);
notesRouter.delete("/:id", isAuth, deleteNote);
notesRouter.put("/:id", isAuth, updateNoteText);
notesRouter.post("/:id/extras", isAuth, generateNoteExtra);
notesRouter.post("/:id/quiz-attempt", isAuth, saveQuizAttempt);
notesRouter.post("/:id/topic-explanation", isAuth, getTopicExplanation);
notesRouter.post("/:id/flashcards/review", isAuth, reviewFlashcard);
notesRouter.get("/:id/flashcards/schedule", isAuth, getFlashcardSchedule);
notesRouter.get("/readiness-summary", isAuth, getReadinessSummary);
notesRouter.get("/:id/readiness", isAuth, getReadiness);
notesRouter.get("/:id", isAuth, getSingleNotes);

export default notesRouter