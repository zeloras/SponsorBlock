import { VideoID } from "../types";
import Config from "../config";

export interface TranscriptSegment {
    text: string;
    start: number;
    duration: number;
}

export interface Transcript {
    segments: TranscriptSegment[];
    videoId: VideoID;
}

/**
 * Extract YouTube transcript using native YouTube transcript UI.
 * Clicks the "Show transcript" button and reads from DOM elements.
 */
export async function getYoutubeTranscriptFromDOM(
    videoId: VideoID,
): Promise<Transcript> {
    console.log("[Transcript DOM] Fetching transcript for:", videoId);

    try {
        // Method 1: Try to extract from YouTube's native transcript panel
        const transcriptFromUI = await extractFromTranscriptPanel();
        if (transcriptFromUI && transcriptFromUI.length > 0) {
            console.log(
                "[Transcript DOM] Successfully extracted from UI panel:",
                transcriptFromUI.length,
                "segments",
            );
            return {
                segments: transcriptFromUI,
                videoId,
            };
        }

        // Method 2: Fallback to ytInitialPlayerResponse + fetch
        console.log(
            "[Transcript DOM] UI panel not available, trying API method",
        );
        const transcriptFromAPI = await extractFromPlayerResponse();
        if (transcriptFromAPI && transcriptFromAPI.length > 0) {
            console.log(
                "[Transcript DOM] Successfully extracted from API:",
                transcriptFromAPI.length,
                "segments",
            );
            return {
                segments: transcriptFromAPI,
                videoId,
            };
        }

        throw new Error("No transcript available for this video");
    } catch (error) {
        console.error("[Transcript DOM] Error:", error);
        throw error;
    }
}

/**
 * Extract transcript from YouTube's native transcript panel UI
 */
async function extractFromTranscriptPanel(): Promise<
    TranscriptSegment[] | null
> {
    console.log("[Transcript DOM] Attempting to extract from transcript panel");

    // Check if transcript panel is already visible
    let transcriptContainer = document.querySelector(
        Config.config.transcriptContainerSelector,
    ) as HTMLElement;

    // If not visible, try to click the "Show transcript" button
    if (!transcriptContainer) {
        console.log(
            "[Transcript DOM] Transcript panel not visible, looking for button",
        );

        const transcriptButton = document.querySelector(
            Config.config.transcriptButtonSelector,
        ) as HTMLButtonElement;

        if (transcriptButton) {
            console.log(
                "[Transcript DOM] Found transcript button, clicking...",
            );
            transcriptButton.click();

            // Wait for transcript panel to load
            await new Promise((resolve) => setTimeout(resolve, 1000));

            // Try multiple times with increasing delays
            for (let i = 0; i < 5; i++) {
                transcriptContainer = document.querySelector(
                    Config.config.transcriptContainerSelector,
                ) as HTMLElement;
                if (transcriptContainer) {
                    console.log("[Transcript DOM] Transcript panel loaded");
                    break;
                }
                console.log(
                    `[Transcript DOM] Waiting for panel... attempt ${i + 1}/5`,
                );
                await new Promise((resolve) => setTimeout(resolve, 500));
            }
        }
    }

    if (!transcriptContainer) {
        console.log("[Transcript DOM] Transcript panel not available");
        return null;
    }

    // YouTube lazy-loads transcript segments, need to scroll to load all
    console.log("[Transcript DOM] Loading all transcript segments...");
    await scrollToLoadAllSegments(transcriptContainer);

    // Extract segments from the panel
    const segmentElements = transcriptContainer.querySelectorAll(
        Config.config.transcriptSegmentSelector,
    );

    if (!segmentElements || segmentElements.length === 0) {
        console.log("[Transcript DOM] No segment elements found in panel");
        return null;
    }

    console.log(
        "[Transcript DOM] Found",
        segmentElements.length,
        "segment elements",
    );

    const segments: TranscriptSegment[] = [];

    for (const element of segmentElements) {
        try {
            // Get timestamp element
            const timestampElement = element.querySelector(
                Config.config.transcriptTimestampSelector,
            ) as HTMLElement;

            // Get text element
            const textElement = element.querySelector(
                Config.config.transcriptTextSelector,
            ) as HTMLElement;

            if (!timestampElement || !textElement) {
                // Try alternative selectors
                const altTimestamp = element.querySelector(
                    '[class*="timestamp"]',
                ) as HTMLElement;
                const altText = element.querySelector(
                    '[class*="text"]',
                ) as HTMLElement;

                if (!altTimestamp || !altText) {
                    continue;
                }

                const timeStr = altTimestamp.textContent?.trim();
                const text = altText.textContent?.trim();

                if (timeStr && text) {
                    const startTime = parseYouTubeTimestamp(timeStr);
                    if (startTime !== null) {
                        segments.push({
                            text: text,
                            start: startTime,
                            duration: 0, // Will be calculated later
                        });
                    }
                }
                continue;
            }

            const timeStr = timestampElement.textContent?.trim();
            const text = textElement.textContent?.trim();

            if (!timeStr || !text) {
                continue;
            }

            const startTime = parseYouTubeTimestamp(timeStr);
            if (startTime === null) {
                console.warn(
                    "[Transcript DOM] Could not parse timestamp:",
                    timeStr,
                );
                continue;
            }

            segments.push({
                text: text,
                start: startTime,
                duration: 0, // Will be calculated later
            });
        } catch (error) {
            console.warn("[Transcript DOM] Error parsing segment:", error);
        }
    }

    // Calculate durations
    for (let i = 0; i < segments.length - 1; i++) {
        segments[i].duration = segments[i + 1].start - segments[i].start;
    }
    // Last segment gets a default duration
    if (segments.length > 0) {
        segments[segments.length - 1].duration = 5;
    }

    return segments.length > 0 ? segments : null;
}

/**
 * Scroll through transcript container to load all lazy-loaded segments
 */
async function scrollToLoadAllSegments(container: HTMLElement): Promise<void> {
    const segmentsContainer = container.querySelector(
        "#segments-container",
    ) as HTMLElement;

    if (!segmentsContainer) {
        console.log("[Transcript DOM] No segments-container found");
        return;
    }

    let previousCount = 0;
    let stableCount = 0;
    const maxAttempts = 50; // Prevent infinite loop

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        // Get current segment count
        const currentSegments = container.querySelectorAll(
            Config.config.transcriptSegmentSelector,
        );
        const currentCount = currentSegments.length;

        console.log(
            `[Transcript DOM] Scroll attempt ${attempt + 1}: ${currentCount} segments loaded`,
        );

        // If count hasn't changed for 3 iterations, we're done
        if (currentCount === previousCount) {
            stableCount++;
            if (stableCount >= 3) {
                console.log(
                    "[Transcript DOM] Segment count stable, all segments loaded",
                );
                break;
            }
        } else {
            stableCount = 0;
        }

        previousCount = currentCount;

        // Scroll to bottom of segments container
        segmentsContainer.scrollTop = segmentsContainer.scrollHeight;

        // Wait for lazy load
        await new Promise((resolve) => setTimeout(resolve, 200));
    }

    // Scroll back to top
    segmentsContainer.scrollTop = 0;
    await new Promise((resolve) => setTimeout(resolve, 100));
}

/**
 * Parse YouTube timestamp format (MM:SS or HH:MM:SS) to seconds
 */
function parseYouTubeTimestamp(timestamp: string): number | null {
    try {
        const parts = timestamp.split(":").map((p) => parseInt(p.trim(), 10));

        if (parts.some(isNaN)) {
            return null;
        }

        if (parts.length === 2) {
            // MM:SS
            return parts[0] * 60 + parts[1];
        } else if (parts.length === 3) {
            // HH:MM:SS
            return parts[0] * 3600 + parts[1] * 60 + parts[2];
        }

        return null;
    } catch {
        return null;
    }
}

/**
 * Fallback: Extract from ytInitialPlayerResponse and fetch transcript XML
 */
async function extractFromPlayerResponse(): Promise<
    TranscriptSegment[] | null
> {
    console.log("[Transcript DOM] Attempting to extract from player response");

    const playerResponse = await extractPlayerResponse();

    if (!playerResponse) {
        console.log("[Transcript DOM] Could not extract player response");
        return null;
    }

    const captions = playerResponse?.captions?.playerCaptionsTracklistRenderer;

    if (
        !captions ||
        !captions.captionTracks ||
        captions.captionTracks.length === 0
    ) {
        console.log("[Transcript DOM] No caption tracks in player response");
        return null;
    }

    console.log(
        "[Transcript DOM] Available languages:",
        captions.captionTracks.map(
            (track: any) => `${track.languageCode} (${track.name?.simpleText})`,
        ),
    );

    // Prefer English, fall back to first available
    let selectedTrack = captions.captionTracks.find(
        (track: any) =>
            track.languageCode === "en" || track.languageCode.startsWith("en-"),
    );

    if (!selectedTrack) {
        selectedTrack = captions.captionTracks[0];
        console.log(
            "[Transcript DOM] Using first available:",
            selectedTrack.languageCode,
        );
    } else {
        console.log(
            "[Transcript DOM] Using English:",
            selectedTrack.languageCode,
        );
    }

    const transcriptURL = selectedTrack.baseUrl;

    if (!transcriptURL) {
        console.log("[Transcript DOM] No baseUrl found");
        return null;
    }

    // Fetch transcript XML
    const transcriptResponse = await fetch(transcriptURL);

    if (!transcriptResponse.ok) {
        console.log(
            "[Transcript DOM] Failed to fetch transcript:",
            transcriptResponse.status,
        );
        return null;
    }

    const transcriptBody = await transcriptResponse.text();

    if (transcriptBody.length === 0) {
        console.log("[Transcript DOM] Empty transcript response");
        return null;
    }

    console.log(
        "[Transcript DOM] Transcript XML length:",
        transcriptBody.length,
    );

    // Parse XML
    const RE_XML_TRANSCRIPT =
        /<text start="([^"]*)" dur="([^"]*)">([^<]*)<\/text>/g;
    const results = [...transcriptBody.matchAll(RE_XML_TRANSCRIPT)];

    const segments: TranscriptSegment[] = results.map((result) => {
        const text = decodeHTMLEntities(result[3]);

        return {
            text: text,
            start: parseFloat(result[1]),
            duration: parseFloat(result[2]),
        };
    });

    return segments.length > 0 ? segments : null;
}

/**
 * Extract ytInitialPlayerResponse from the page
 */
async function extractPlayerResponse(): Promise<any> {
    // Method 1: Try window.ytInitialPlayerResponse
    if (
        typeof window !== "undefined" &&
        (window as any).ytInitialPlayerResponse
    ) {
        console.log("[Transcript DOM] Found ytInitialPlayerResponse on window");
        return (window as any).ytInitialPlayerResponse;
    }

    // Method 2: Parse from script tags
    const scripts = document.querySelectorAll("script");
    for (const script of scripts) {
        const content = script.textContent || "";

        const match = content.match(
            /var ytInitialPlayerResponse\s*=\s*({.+?});/s,
        );
        if (match) {
            try {
                console.log(
                    "[Transcript DOM] Found ytInitialPlayerResponse in script tag",
                );
                return JSON.parse(match[1]);
            } catch (e) {
                console.warn(
                    "[Transcript DOM] Failed to parse player response:",
                    e,
                );
            }
        }
    }

    // Method 3: Try ytplayer.config
    if (
        typeof window !== "undefined" &&
        (window as any).ytplayer?.config?.args
    ) {
        const args = (window as any).ytplayer.config.args;
        if (args.player_response) {
            try {
                console.log(
                    "[Transcript DOM] Found player_response in ytplayer.config",
                );
                return JSON.parse(args.player_response);
            } catch (e) {
                console.warn(
                    "[Transcript DOM] Failed to parse player_response:",
                    e,
                );
            }
        }
    }

    return null;
}

/**
 * Decode HTML entities
 */
function decodeHTMLEntities(text: string): string {
    return text
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'")
        .replace(/\n/g, " ")
        .trim();
}

/**
 * Format transcript for AI with timestamps
 */
export function formatTranscriptForAI(transcript: Transcript): string {
    let formatted = "";

    for (const segment of transcript.segments) {
        const timestamp = `[${formatTime(segment.start)}]`;
        formatted += `${timestamp} ${segment.text}\n`;
    }

    return formatted;
}

/**
 * Format time in MM:SS or HH:MM:SS format
 */
function formatTime(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    } else {
        return `${minutes}:${secs.toString().padStart(2, "0")}`;
    }
}
