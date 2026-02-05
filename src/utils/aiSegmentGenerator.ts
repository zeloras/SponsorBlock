import Config from "../config";
import {
    Category,
    SponsorTime,
    SponsorSourceType,
    ActionType,
    SegmentUUID,
} from "../types";
import {
    getTranscriptViaMessaging,
    formatTranscriptForAI,
    Transcript,
} from "./transcriptMessaging";

export interface AIGeneratedSegment {
    segment: [number, number];
    category: Category;
    description?: string;
}

export interface AIGenerationResult {
    success: boolean;
    segments?: SponsorTime[];
    error?: string;
}

async function callGemini(transcript: string): Promise<AIGeneratedSegment[]> {
    const apiKey = Config.config.geminiApiKey;
    const model = Config.config.geminiModel;

    if (!apiKey) {
        throw new Error("Gemini API key not configured");
    }

    const systemPrompt = `You are a precise video segment analyzer. Identify EXACT time ranges for skipable content.

CRITICAL RULES:
1. BE CONSERVATIVE: Only mark segments you are 100% certain about
2. Mark ONLY the specific seconds where skipable content occurs
3. Create separate segments for each occurrence
4. Use EXACT timestamps from the transcript
5. Look for EXPLICIT language patterns (see examples below)
6. When in doubt, DO NOT mark it - false negatives are better than false positives

${Config.config.aiSegmentPrompt}`;

    try {
        const response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    contents: [
                        {
                            parts: [
                                {
                                    text: `${systemPrompt}\n\nTranscript:\n\n${transcript}\n\nReturn COMPLETE JSON array with ALL segments. Format: [{"segment": [start, end], "category": "interaction"}]. NO description field. Start with [ and end with ].`,
                                },
                            ],
                        },
                    ],
                    generationConfig: {
                        temperature: 0.2,
                        responseMimeType: "application/json",
                    },
                }),
            },
        );

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(
                `Gemini API error: ${response.status} - ${errorData.error?.message || response.statusText}`,
            );
        }

        const data = await response.json();

        if (
            !data.candidates ||
            !data.candidates[0] ||
            !data.candidates[0].content ||
            !data.candidates[0].content.parts ||
            !data.candidates[0].content.parts[0]
        ) {
            throw new Error("Invalid response from Gemini API");
        }

        const content = data.candidates[0].content.parts[0].text;

        // Gemini returns JSON as a string, parse it directly
        const segments = JSON.parse(content);

        if (!Array.isArray(segments)) {
            throw new Error("Gemini response is not an array");
        }

        return segments.map((seg) => ({
            segment: [
                typeof seg.segment[0] === "number"
                    ? seg.segment[0]
                    : parseFloat(seg.segment[0]),
                typeof seg.segment[1] === "number"
                    ? seg.segment[1]
                    : parseFloat(seg.segment[1]),
            ],
            category: seg.category as Category,
            description: "",
        }));
    } catch (error) {
        console.error("Error calling Gemini:", error);
        throw error;
    }
}

async function callAI(transcript: string): Promise<AIGeneratedSegment[]> {
    return callGemini(transcript);
}

/**
 * Process transcript in chunks for long videos (handles 3+ hour podcasts)
 */
async function processTranscriptInChunks(
    formattedTranscript: string,
    segments: any[],
    videoDuration: number,
): Promise<AIGeneratedSegment[]> {
    const MAX_CHARS_PER_CHUNK = 50000; // ~12k tokens - larger chunks for better context
    const OVERLAP_SECONDS = 90; // 90 second overlap for better context continuity

    // If transcript is short enough, process normally
    if (formattedTranscript.length < MAX_CHARS_PER_CHUNK) {
        console.log("[AI Chunking] Transcript short enough for single request");
        console.log(
            "[AI Chunking] Transcript length:",
            formattedTranscript.length,
            "chars",
        );
        return await callAI(formattedTranscript);
    }

    console.log(
        "[AI Chunking] Long transcript detected, splitting into chunks",
    );
    console.log("[AI Chunking] Total segments:", segments.length);
    console.log("[AI Chunking] Video duration:", videoDuration);

    const allSegments: AIGeneratedSegment[] = [];
    let currentChunkSegments: any[] = [];
    let currentChunkLength = 0;
    let chunkIndex = 0;

    for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];
        const segmentText = `[${formatTimeForChunking(segment.start)}] ${segment.text}\n`;

        // If adding this segment would exceed the limit, process current chunk
        if (
            currentChunkLength + segmentText.length > MAX_CHARS_PER_CHUNK &&
            currentChunkSegments.length > 0
        ) {
            chunkIndex++;
            console.log(
                `[AI Chunking] Processing chunk ${chunkIndex} (${currentChunkSegments.length} segments)`,
            );

            const chunkTranscript = currentChunkSegments
                .map((s) => `[${formatTimeForChunking(s.start)}] ${s.text}`)
                .join("\n");

            const chunkSegments = await callAI(chunkTranscript);
            allSegments.push(...chunkSegments);

            // Start new chunk with overlap
            const overlapStart =
                currentChunkSegments[currentChunkSegments.length - 1].start -
                OVERLAP_SECONDS;
            currentChunkSegments = segments
                .slice(i)
                .filter(
                    (s) => s.start >= overlapStart && s.start < segment.start,
                );
            currentChunkLength = currentChunkSegments.reduce(
                (acc, s) =>
                    acc +
                    `[${formatTimeForChunking(s.start)}] ${s.text}\n`.length,
                0,
            );
        }

        currentChunkSegments.push(segment);
        currentChunkLength += segmentText.length;
    }

    // Process final chunk
    if (currentChunkSegments.length > 0) {
        chunkIndex++;
        console.log(
            `[AI Chunking] Processing final chunk ${chunkIndex} (${currentChunkSegments.length} segments)`,
        );

        const chunkTranscript = currentChunkSegments
            .map((s) => `[${formatTimeForChunking(s.start)}] ${s.text}`)
            .join("\n");

        const chunkSegments = await callAI(chunkTranscript);
        allSegments.push(...chunkSegments);
    }

    console.log(
        `[AI Chunking] Total segments from ${chunkIndex} chunks:`,
        allSegments.length,
    );

    // Remove duplicates from overlapping chunks
    const deduped = deduplicateSegments(allSegments);
    console.log("[AI Chunking] After deduplication:", deduped.length);

    return deduped;
}

/**
 * Remove duplicate segments from overlapping chunks
 */
function deduplicateSegments(
    segments: AIGeneratedSegment[],
): AIGeneratedSegment[] {
    const seen = new Set<string>();
    const unique: AIGeneratedSegment[] = [];

    for (const segment of segments) {
        const key = `${segment.segment[0]}-${segment.segment[1]}-${segment.category}`;
        if (!seen.has(key)) {
            seen.add(key);
            unique.push(segment);
        }
    }

    return unique;
}

/**
 * Format time for chunking (simpler than display format)
 */
function formatTimeForChunking(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    } else {
        return `${minutes}:${secs.toString().padStart(2, "0")}`;
    }
}

function validateAndFilterSegments(
    segments: AIGeneratedSegment[],
    videoDuration: number,
): AIGeneratedSegment[] {
    const validSegments: AIGeneratedSegment[] = [];

    for (const segment of segments) {
        const [start, end] = segment.segment;

        if (start < 0 || end < 0 || start >= end) {
            console.warn(`Invalid segment times: [${start}, ${end}]`);
            continue;
        }

        if (end > videoDuration) {
            console.warn(
                `Segment end time ${end} exceeds video duration ${videoDuration}`,
            );
            continue;
        }

        if (
            !["sponsor", "interaction", "selfpromo", "intro", "outro"].includes(
                segment.category,
            )
        ) {
            console.warn(`Invalid category: ${segment.category}`);
            continue;
        }

        validSegments.push(segment);
    }

    return validSegments;
}

function convertToSponsorTimes(
    aiSegments: AIGeneratedSegment[],
    videoDuration: number,
): SponsorTime[] {
    return aiSegments.map((aiSeg) => ({
        segment: aiSeg.segment,
        UUID: null as any as SegmentUUID,
        category: aiSeg.category,
        actionType: ActionType.Skip,
        description: aiSeg.description,
        source: SponsorSourceType.Local,
        videoDuration: videoDuration,
    }));
}

export async function generateAISegments(
    videoId: string,
    videoDuration: number,
): Promise<AIGenerationResult> {
    try {
        if (!Config.config.aiSegmentGenerationEnabled) {
            return {
                success: false,
                error: "AI segment generation is not enabled",
            };
        }

        if (!Config.config.geminiApiKey) {
            return {
                success: false,
                error: "Gemini API key not configured. Please add it in settings.",
            };
        }

        const transcript = await getTranscriptViaMessaging(videoId);

        if (!transcript.segments || transcript.segments.length === 0) {
            return {
                success: false,
                error: "No transcript available for this video",
            };
        }

        const formattedTranscript = formatTranscriptForAI(transcript);

        console.log(
            "[AI Generation] Total transcript length:",
            formattedTranscript.length,
            "chars",
        );
        console.log(
            "[AI Generation] Total segments:",
            transcript.segments.length,
        );

        // For very long videos (>90 minutes), process in chunks
        const aiSegments = await processTranscriptInChunks(
            formattedTranscript,
            transcript.segments,
            videoDuration,
        );

        if (!aiSegments || aiSegments.length === 0) {
            return {
                success: false,
                error: "AI did not generate any segments",
            };
        }

        const validSegments = validateAndFilterSegments(
            aiSegments,
            videoDuration,
        );

        if (validSegments.length === 0) {
            return {
                success: false,
                error: "No valid segments were generated",
            };
        }

        const sponsorTimes = convertToSponsorTimes(
            validSegments,
            videoDuration,
        );

        return {
            success: true,
            segments: sponsorTimes,
        };
    } catch (error) {
        console.error("Error generating AI segments:", error);
        return {
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Unknown error occurred",
        };
    }
}
