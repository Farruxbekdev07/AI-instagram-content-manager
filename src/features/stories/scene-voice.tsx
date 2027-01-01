"use client";

import { useState } from "react";
import type { StoryScene } from "@/server/db/schema";
import type { SceneVoiceView } from "@/server/scene-voices";
import type { SceneMedia } from "./media-types";
import { generateSceneVoiceAction } from "./scene-clip-actions";
import { isActive, SceneJobProgress, useSceneRequest, type SceneRequestProps } from "./scene-clips";
import { VOICES, voiceOf, type Voice } from "./story-format";

type Props = SceneRequestProps & {
  scene: StoryScene;
  /** The episode's files. */
  media: Map<string, SceneMedia>;
  job?: SceneVoiceView;
  /** One narrator for the whole episode, chosen on any scene. */
  voice: Voice;
  onVoice: (voice: Voice) => void;
  onUse: (media: SceneMedia) => void;
};

/** Generates the voice-over of a scene from its narration. */
export function SceneVoice({ episodeId, index, scene, media, job, voice, onVoice, blocked, onBusy, onIdentified, onUse, refresh }: Props) {
  const { pending, problem, request } = useSceneRequest({ onBusy, onIdentified, refresh });
  if (job && isActive(job)) return <SceneJobProgress job={job} running="Reading the narration…" progress={`Generating the voice-over of scene ${index + 1}`} cancel="Cancel voice-over" note="It usually takes under a minute. You can leave this page; the voice is added to the scene when it is ready." refresh={refresh} />;

  const finished = job?.media;
  const own = Boolean(finished && finished.id === scene.audioId);
  const earlier = own && job?.sourceId ? media.get(job.sourceId) : undefined;
  const reason = scene.narration.trim() ? blocked : "Write the narration first.";
  const message = problem || job?.message;
  return <div className="grid gap-1.5 text-sm">
    <div className="flex flex-wrap items-center gap-4">
      <select aria-label={`Narrator of scene ${index + 1}`} value={voice} onChange={(event) => onVoice(voiceOf(event.target.value))} className="rounded-xl border border-line bg-white px-3 py-2">
        {Object.entries(VOICES).map(([name, description]) => <option key={name} value={name}>{name} ({description})</option>)}
      </select>
      <button type="button" disabled={pending || Boolean(reason)} className="rounded-xl border border-line px-3 py-2 font-medium disabled:opacity-60"
        onClick={() => void request(() => generateSceneVoiceAction({ episodeId, index, sceneId: scene.id, audioId: scene.audioId, voice }))}>
        {pending ? "Starting…" : own ? "Generate the voice again" : scene.audioId ? "Replace with a generated voice" : "Generate voice-over"}
      </button>
      {finished && !own && <button type="button" onClick={() => onUse(finished)} className="font-semibold text-brand">Use the generated voice</button>}
      {earlier && <button type="button" onClick={() => onUse(earlier)} className="font-semibold text-brand">Back to the earlier sound</button>}
      {reason && !pending && <span className="text-xs text-muted">{reason}</span>}
    </div>
    <span className="text-xs text-muted">Reads the narration above aloud with an AI voice, using your AI budget.{scene.audioId ? " The sound it replaces is kept for two days." : ""}</span>
    {message && <span role="alert" className="text-xs text-red-600">{message}</span>}
  </div>;
}
