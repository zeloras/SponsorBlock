import { VideoID } from "../types";
import { TranscriptResponse, TranscriptSegment } from "../messageTypes";

export interface Transcript {
    segments: TranscriptSegment[];
    videoId: VideoID;
}

/**
 * Request transcript from the content script running on the YouTube page.
 * This uses messaging to communicate with the content script which can
 * access the page's DOM and make requests from the youtube.com context.
 */
export async function getTranscriptViaMessaging(
    videoId: VideoID,
): Promise<Transcript> {
    console.log("[Transcript Messaging] Requesting transcript for:", videoId);

    return new Promise((resolve, reject) => {
        // Get the active tab
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (!tabs || tabs.length === 0) {
                reject(new Error("No active tab found"));
                return;
            }

            const activeTab = tabs[0];

            if (!activeTab.id) {
                reject(new Error("Active tab has no ID"));
                return;
            }

            // Check if we're on a YouTube page
            if (
                !activeTab.url ||
                (!activeTab.url.includes("youtube.com/watch") &&
                    !activeTab.url.includes("youtu.be/"))
            ) {
                reject(
                    new Error(
                        "Not on a YouTube video page. Please navigate to a YouTube video.",
                    ),
                );
                return;
            }

            // Send message to content script
            chrome.tabs.sendMessage(
                activeTab.id,
                {
                    message: "getTranscriptFromDOM",
                    videoId: videoId,
                },
                (response: TranscriptResponse) => {
                    // Check for errors
                    if (chrome.runtime.lastError) {
                        console.error(
                            "[Transcript Messaging] Chrome runtime error:",
                            chrome.runtime.lastError,
                        );
                        reject(
                            new Error(
                                `Failed to communicate with content script: ${chrome.runtime.lastError.message}`,
                            ),
                        );
                        return;
                    }

                    if (!response) {
                        reject(
                            new Error(
                                "No response from content script. Make sure you're on a YouTube video page.",
                            ),
                        );
                        return;
                    }

                    if (!response.success) {
                        console.error(
                            "[Transcript Messaging] Error from content script:",
                            response.error,
                        );
                        reject(
                            new Error(
                                response.error ||
                                    "Failed to get transcript from page",
                            ),
                        );
                        return;
                    }

                    if (!response.segments || response.segments.length === 0) {
                        reject(
                            new Error(
                                "No transcript segments returned from content script",
                            ),
                        );
                        return;
                    }

                    console.log(
                        "[Transcript Messaging] Successfully received",
                        response.segments.length,
                        "segments",
                    );

                    resolve({
                        segments: response.segments,
                        videoId: response.videoId || videoId,
                    });
                },
            );
        });
    });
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

    console.log(
        `[Transcript Format] Formatted ${transcript.segments.length} segments, ${formatted.length} chars`,
    );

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
