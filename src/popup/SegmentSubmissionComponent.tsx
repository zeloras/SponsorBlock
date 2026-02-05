import * as React from "react";
import { VideoID } from "../types";
import Config from "../config";
import { Message, MessageResponse } from "../messageTypes";
import { LoadingStatus } from "./PopupComponent";
import { generateAISegments } from "../utils/aiSegmentGenerator";

interface SegmentSubmissionComponentProps {
    videoID: VideoID;
    status: LoadingStatus;

    sendMessage: (request: Message) => Promise<MessageResponse>;
}

export const SegmentSubmissionComponent = (
    props: SegmentSubmissionComponentProps,
) => {
    const segments = Config.local.unsubmittedSegments[props.videoID];

    const [showSubmitButton, setShowSubmitButton] = React.useState(
        segments && segments.length > 0,
    );
    const [showStartSegment, setShowStartSegment] = React.useState(
        !segments || segments[segments.length - 1].segment.length === 2,
    );
    const [isGenerating, setIsGenerating] = React.useState(false);
    const [aiMessage, setAiMessage] = React.useState<string>("");

    const handleAIGeneration = async () => {
        setIsGenerating(true);
        setAiMessage("");

        try {
            const videoDurationResponse = (await props.sendMessage({
                message: "getVideoDuration",
            })) as { duration: number };
            const videoDuration = videoDurationResponse.duration || 0;

            if (!videoDuration || videoDuration <= 0) {
                setAiMessage("✗ Could not get video duration");
                setIsGenerating(false);
                return;
            }

            const result = await generateAISegments(
                props.videoID,
                videoDuration,
            );

            if (result.success && result.segments) {
                const existingSegments =
                    Config.local.unsubmittedSegments[props.videoID] || [];
                Config.local.unsubmittedSegments[props.videoID] = [
                    ...existingSegments,
                    ...result.segments,
                ];
                Config.forceLocalUpdate("unsubmittedSegments");

                setShowSubmitButton(true);
                setShowStartSegment(
                    Config.local.unsubmittedSegments[props.videoID][
                        Config.local.unsubmittedSegments[props.videoID].length -
                            1
                    ].segment.length === 2,
                );

                setAiMessage(
                    `✓ Generated ${result.segments.length} segment${result.segments.length > 1 ? "s" : ""}`,
                );

                props.sendMessage({ message: "update" });
            } else {
                setAiMessage(
                    `✗ ${result.error || "Failed to generate segments"}`,
                );
            }
        } catch (error) {
            setAiMessage(
                `✗ Error: ${error instanceof Error ? error.message : "Unknown error"}`,
            );
        } finally {
            setIsGenerating(false);
        }
    };

    return (
        <div
            id="mainControls"
            className={props.status === LoadingStatus.Loading ? "hidden" : ""}
        >
            <h1 className="sbHeader">
                {chrome.i18n.getMessage("recordTimesDescription")}
            </h1>
            <sub className="sponsorStartHint grey-text">
                {chrome.i18n.getMessage("popupHint")}
            </sub>
            <div style={{ textAlign: "center", margin: "8px 0" }}>
                <button
                    id="sponsorStart"
                    className="sbMediumButton"
                    style={{ marginRight: "8px" }}
                    onClick={() => {
                        props.sendMessage({
                            from: "popup",
                            message: "sponsorStart",
                        });

                        setShowStartSegment(!showStartSegment);
                        setShowSubmitButton(true);

                        // Once data is saved, make sure it is correct
                        setTimeout(() => {
                            const segments =
                                Config.local.unsubmittedSegments[props.videoID];
                            setShowStartSegment(
                                !segments ||
                                    segments[segments.length - 1].segment
                                        .length === 2,
                            );

                            setShowSubmitButton(
                                segments && segments.length > 0,
                            );
                        }, 200);
                    }}
                >
                    {showStartSegment
                        ? chrome.i18n.getMessage("sponsorStart")
                        : chrome.i18n.getMessage("sponsorEnd")}
                </button>
                <button
                    id="submitTimes"
                    className={
                        "sbMediumButton " + (showSubmitButton ? "" : "hidden")
                    }
                    onClick={() => {
                        props.sendMessage({
                            message: "submitTimes",
                        });
                    }}
                >
                    {chrome.i18n.getMessage("OpenSubmissionMenu")}
                </button>
            </div>
            {Config.config.aiSegmentGenerationEnabled && (
                <div style={{ textAlign: "center", margin: "8px 0" }}>
                    <button
                        id="aiGenerateSegments"
                        className="sbMediumButton"
                        onClick={handleAIGeneration}
                        disabled={isGenerating}
                    >
                        {isGenerating
                            ? "Generating..."
                            : "Generate AI Segments"}
                    </button>
                    {aiMessage && (
                        <div
                            style={{
                                marginTop: "4px",
                                fontSize: "12px",
                                color: aiMessage.startsWith("✓")
                                    ? "#0a0"
                                    : "#a00",
                            }}
                        >
                            {aiMessage}
                        </div>
                    )}
                </div>
            )}
            <span
                id="submissionHint"
                className={showSubmitButton ? "" : "hidden"}
            >
                {chrome.i18n.getMessage("submissionEditHint")}
            </span>
        </div>
    );
};
