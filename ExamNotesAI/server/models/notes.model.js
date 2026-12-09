import mongoose from "mongoose";
import { NOTE_LANGUAGES, DEFAULT_NOTE_LANGUAGE } from "../utils/noteLanguages.js"

const notesSchema =  new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "UserModel",
        required: true
    },

    topic: {
        type: String,
        required: true
    },

    classLevel: String,
    examType: String,
    language: {
        type: String,
        enum: NOTE_LANGUAGES,
        default: DEFAULT_NOTE_LANGUAGE
    },

    revisionMode: {
        type: Boolean,
        default: false
    },

    includeDiagram: Boolean,
    includeChart: Boolean,
    smartStudySections: {
        type: Boolean,
        default: true
    },
    hasSource: {
        type: Boolean,
        default: false
    },

    content: {
        type: mongoose.Schema.Types.Mixed, // AI response (string / JSON)
        required: true
    },

    extras: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },

    flashcardProgress: [{
        cardIndex: Number,
        box: Number,
        dueAt: Date,
        lastReviewedAt: Date,
        reviewCount: Number,
        lapseCount: Number
    }],

    topicExplanations: [{
        topic: String,
        explanation: String,
        createdAt: Date
    }],

    quizAttempts: [{
        score: Number,
        total: Number,
        wrongTopics: [String],
        perTopicResults: [{
            topic: String,
            correct: Number,
            total: Number
        }],
        takenAt: Date
    }]
},{timestamps:true})

const Notes = mongoose.model("Notes", notesSchema)

export default Notes