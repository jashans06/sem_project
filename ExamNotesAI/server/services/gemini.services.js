const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash"]
const DEFAULT_THINKING_LEVEL = "MINIMAL"

export class GeminiServiceError extends Error {
    constructor(model, status, message) {
        super(`Gemini model ${model} failed (${status}): ${message}`)
        this.name = "GeminiServiceError"
        this.model = model
        this.status = status
    }
}

export const generateGeminiResponse = async (prompt, options = {}) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim()
    if (!apiKey) {
        throw new Error("GEMINI_API_KEY is not configured on the backend")
    }

    const thinkingLevel = options.thinkingLevel || DEFAULT_THINKING_LEVEL
    const generationConfig = {
        responseMimeType: "application/json",
        thinkingConfig: {
            thinkingLevel
        },
        ...(Number.isInteger(options.maxOutputTokens) && options.maxOutputTokens > 0
            ? { maxOutputTokens: options.maxOutputTokens }
            : {})
    }

    for (const [modelIndex, model] of GEMINI_MODELS.entries()) {
        const startedAt = Date.now()
        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    contents: [
                        {
                            parts: [
                                {
                                    text: prompt
                                }
                            ]
                        }
                    ],
                    generationConfig
                })
            }
        )

        const rawBody = await response.text()
        let data = {}
        try {
            data = rawBody ? JSON.parse(rawBody) : {}
        } catch {
            if (!response.ok) {
                data = { error: { message: rawBody.slice(0, 200) || "Non-JSON error response" } }
            } else {
                throw new Error(`Gemini model ${model} returned invalid JSON envelope`)
            }
        }

        const durationMs = Date.now() - startedAt
        if (!response.ok) {
            const error = new GeminiServiceError(
                model,
                response.status,
                data.error?.message || "Unknown provider error"
            )
            if (response.status === 503 && modelIndex < GEMINI_MODELS.length - 1) {
                console.warn(`${error.message} after ${durationMs}ms; trying ${GEMINI_MODELS[modelIndex + 1]}`)
                continue
            }
            throw error
        }

        const text = data.candidates?.[0]?.content?.parts?.[0]?.text
        if (!text) {
            throw new Error(`Gemini model ${model} returned no generated text`)
        }

        const usage = data.usageMetadata
        console.info(
            `Gemini ${model} succeeded in ${durationMs}ms` +
            (usage
                ? ` (prompt=${usage.promptTokenCount ?? "?"}, output=${usage.candidatesTokenCount ?? "?"}, thoughts=${usage.thoughtsTokenCount ?? 0})`
                : "")
        )

        const cleanText = text
            .replace(/```json/g, "")
            .replace(/```/g, "")
            .trim()

        try {
            return JSON.parse(cleanText)
        } catch {
            throw new Error(`Gemini model ${model} returned invalid JSON`)
        }
    }
}