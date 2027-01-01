"use client";

import { useRef, useState, useTransition } from "react";
import type { FormActionState } from "@/features/forms/action-state";
import type { StoryCharacter, StoryScene } from "@/server/db/schema";
import type { ReelView } from "@/server/reels/service";
import type { SceneClipView } from "@/server/scene-clips";
import { saveEpisodeAction } from "./actions";
import type { SceneMedia } from "./media-types";
import { field } from "./new-series-form";
import { ReelPanel } from "./reel-panel";
import type { SceneVoiceView } from "@/server/scene-voices";
import { SceneClip, useSceneJobs } from "./scene-clips";
import { SceneFile } from "./scene-files";
import { SceneVoice } from "./scene-voice";
import { composeScenePrompt, totalSeconds, voiceOf } from "./story-format";

const MAX_SCENES = 12;

type Props = {
  series: { visualStyle: string; characters: StoryCharacter[] };
  episode: { id: string; title: string; summary: string; scenes: StoryScene[]; caption: string; hashtags: string[] };
  /** Absent when this server cannot assemble Reels. */
  reel?: { media: SceneMedia[]; reels: ReelView[] };
  /** Absent when this server cannot generate clips. */
  clips?: { durations: number[]; acceptsImage: boolean; initial: SceneClipView[] };
  /** Absent when this server cannot generate voice-overs. Newest first. */
  voices?: SceneVoiceView[];
};

export function EpisodeEditor({ series, episode, reel, clips, voices }: Props) {
  const [title, setTitle] = useState(episode.title);
  const [summary, setSummary] = useState(episode.summary);
  // A stable key per row, so removing one does not move text into another.
  const [scenes, setScenes] = useState(() => episode.scenes.map((scene, index) => ({ ...scene, key: index })));
  const [caption, setCaption] = useState(episode.caption);
  const [hashtags, setHashtags] = useState(episode.hashtags.join(" "));
  const [dirty, setDirty] = useState(false);
  const [savedScenes, setSavedScenes] = useState(episode.scenes.length);
  const [media, setMedia] = useState(() => new Map((reel?.media ?? []).map((item) => [item.id, item])));
  const [voice, setVoice] = useState(() => voiceOf(voices?.[0]?.voice));
  const [uploads, setUploads] = useState(0);
  const [copied, setCopied] = useState<number | null>(null);
  const [state, setState] = useState<FormActionState>({ status: "idle" });
  const [pending, start] = useTransition();
  // Counts changes, so a save that finishes after a newer one does not mark it as saved.
  const revision = useRef(0);

  const touch = () => { revision.current += 1; setDirty(true); setState({ status: "idle" }); };
  const edited = <T,>(set: (value: T) => void) => (value: T) => { set(value); touch(); };
  // From the current scenes, not this render's: an upload can finish long after it began.
  const changeScene = (key: number, values: Partial<StoryScene>) => {
    setScenes((current) => current.map((scene) => (scene.key === key ? { ...scene, ...values } : scene)));
    touch();
  };
  const attach = (key: number, slot: "visualId" | "audioId") => (file: SceneMedia | undefined) => {
    if (file) setMedia((current) => new Map(current).set(file.id, file));
    changeScene(key, { [slot]: file?.id });
  };
  // The server has normally given the file to the saved scene already; the open editor follows.
  const follow = (slot: "visualId" | "audioId") => (job: SceneClipView) => {
    const file = job.media;
    if (!file) return;
    setMedia((current) => new Map(current).set(file.id, file));
    setScenes((current) => current.map((scene) => (scene.id === job.sceneId && (scene[slot] ?? null) === job.sourceId ? { ...scene, [slot]: file.id } : scene)));
    revision.current += 1;
    if (!job.attached) setDirty(true);
  };
  const clipJobs = useSceneJobs(episode.id, "clips", clips?.initial ?? [], follow("visualId"));
  const voiceJobs = useSceneJobs(episode.id, "voices", voices ?? [], follow("audioId"));
  // Not an edit: the server has stored the ID already.
  const identify = (key: number) => (id: string) => setScenes((current) => current.map((scene) => (scene.key === key ? { ...scene, id } : scene)));
  const countUpload = (busy: boolean) => setUploads((current) => current + (busy ? 1 : -1));
  const missing = scenes.findIndex((scene) => !scene.visualId);
  const blocked = uploads > 0 ? "Wait for the uploads to finish." : dirty ? "Save the episode first." : scenes.length === 0 ? "Add scenes first." : missing >= 0 ? `Add a picture or clip to scene ${missing + 1}.` : null;
  const addScene = () => edited(setScenes)([...scenes, { key: Math.max(-1, ...scenes.map((scene) => scene.key)) + 1, narration: "", onScreenText: "", visual: "", durationSeconds: 5, characterIds: [] }]);

  const save = () => start(async () => {
    const saving = revision.current;
    try {
      const result = await saveEpisodeAction({
        episodeId: episode.id, title, summary, caption,
        hashtags: hashtags.split(/\s+/).filter(Boolean),
        scenes: scenes.map(({ key: _key, ...scene }) => scene),
      });
      setState(result);
      if (result.status === "success") {
        if (revision.current === saving) setDirty(false);
        setSavedScenes(scenes.length);
      }
    } catch {
      setState({ status: "error", message: "The request did not complete. Your edits are still here." });
    }
  });

  const copy = async (key: number, scene: StoryScene) => {
    try {
      await navigator.clipboard.writeText(composeScenePrompt(series, scene));
      setCopied(key);
    } catch {
      setState({ status: "error", message: "Copying is blocked in this browser. Select the prompt text instead." });
    }
  };

  return <div className="grid gap-4">
    <section className="grid gap-4 rounded-2xl border border-line bg-white p-5">
      <label className="text-sm font-medium">Episode title<input className={field} value={title} maxLength={140} onChange={(event) => edited(setTitle)(event.target.value)} /></label>
      <label className="text-sm font-medium">Summary<textarea className={`${field} min-h-20`} value={summary} maxLength={800} onChange={(event) => edited(setSummary)(event.target.value)} /></label>
    </section>
    {scenes.length > 0 && <p className="text-sm text-muted">{scenes.length} scenes · {totalSeconds(scenes)} seconds</p>}
    {scenes.map((scene, index) => <section key={scene.key} className="grid gap-3 rounded-2xl border border-line bg-white p-5" aria-label={`Scene ${index + 1}`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Scene {index + 1}</h2>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs">Seconds<input type="number" min={2} max={15} className="w-16 rounded-lg border border-line px-2 py-1" value={scene.durationSeconds} onChange={(event) => changeScene(scene.key, { durationSeconds: Number(event.target.value) })} /></label>
          <button type="button" className="text-xs font-medium text-red-600" onClick={() => edited(setScenes)(scenes.filter((item) => item.key !== scene.key))}>Remove</button>
        </div>
      </div>
      <label className="text-sm font-medium">Narration (voice-over)<textarea className={`${field} min-h-16`} value={scene.narration} maxLength={600} onChange={(event) => changeScene(scene.key, { narration: event.target.value })} /></label>
      <label className="text-sm font-medium">On-screen text<input className={field} value={scene.onScreenText} maxLength={120} onChange={(event) => changeScene(scene.key, { onScreenText: event.target.value })} /></label>
      <label className="text-sm font-medium">Visual (English)<textarea className={`${field} min-h-20`} value={scene.visual} maxLength={600} onChange={(event) => changeScene(scene.key, { visual: event.target.value })} /></label>
      {series.characters.length > 0 && <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="mb-1 font-medium">In this scene</legend>{series.characters.map((character) => <label key={character.id} className="flex items-center gap-1.5"><input type="checkbox" checked={scene.characterIds.includes(character.id)} onChange={(event) => changeScene(scene.key, { characterIds: event.target.checked ? [...scene.characterIds, character.id] : scene.characterIds.filter((id) => id !== character.id) })} />{character.name}</label>)}</fieldset>}
      {reel && <div className="grid gap-3 sm:grid-cols-2">
        <SceneFile episodeId={episode.id} kind="visual" label="Picture or clip" media={scene.visualId ? media.get(scene.visualId) : undefined} onChange={attach(scene.key, "visualId")} onBusy={countUpload} />
        <SceneFile episodeId={episode.id} kind="audio" label="Voice-over (optional)" media={scene.audioId ? media.get(scene.audioId) : undefined} onChange={attach(scene.key, "audioId")} onBusy={countUpload} />
      </div>}
      {reel && clips && <SceneClip
        episodeId={episode.id} index={index} scene={scene} media={media} durations={clips.durations} acceptsImage={clips.acceptsImage} clip={clipJobs.jobs.find((job) => job.sceneId === scene.id)}
        blocked={dirty || pending ? "Save the episode first." : null} onBusy={countUpload} refresh={clipJobs.refresh} onIdentified={identify(scene.key)}
        onUse={attach(scene.key, "visualId")}
      />}
      {reel && voices && <SceneVoice
        episodeId={episode.id} index={index} scene={scene} media={media} job={voiceJobs.jobs.find((job) => job.sceneId === scene.id)} voice={voice} onVoice={setVoice}
        blocked={dirty || pending ? "Save the episode first." : null} onBusy={countUpload} refresh={voiceJobs.refresh} onIdentified={identify(scene.key)}
        onUse={attach(scene.key, "audioId")}
      />}
      <details className="rounded-xl bg-canvas p-3 text-sm">
        <summary className="cursor-pointer font-medium">Video prompt for this scene</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5">{composeScenePrompt(series, scene)}</p>
      </details>
      <button type="button" className="justify-self-start text-sm font-semibold text-brand" onClick={() => void copy(scene.key, scene)}>{copied === scene.key ? "Copied" : "Copy video prompt"}</button>
    </section>)}
    {scenes.length < MAX_SCENES && <button type="button" onClick={addScene} className="justify-self-start text-sm font-semibold text-brand">+ Add scene</button>}
    <section className="grid gap-4 rounded-2xl border border-line bg-white p-5">
      <label className="text-sm font-medium">Instagram caption<textarea className={`${field} min-h-24`} value={caption} maxLength={1500} onChange={(event) => edited(setCaption)(event.target.value)} /></label>
      <label className="text-sm font-medium">Hashtags<input className={field} value={hashtags} onChange={(event) => edited(setHashtags)(event.target.value)} /></label>
    </section>
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" onClick={save} disabled={pending || uploads > 0} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Save episode"}</button>
      {dirty ? <span className="text-sm text-muted">Unsaved changes. Downloads use the last saved version.</span>
        : savedScenes > 0 && <>
          <a className="text-sm font-semibold text-brand" href={`/api/stories/${episode.id}/export?format=txt`}>Download script</a>
          <a className="text-sm font-semibold text-brand" href={`/api/stories/${episode.id}/export?format=srt`}>Download subtitles (.srt)</a>
        </>}
      {state.message && <span role="status" className={`text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</span>}
    </div>
    {reel ? <ReelPanel episodeId={episode.id} blocked={blocked} initialReels={reel.reels} media={reel.media} />
      : <p className="text-sm text-muted">Joining the scenes into a finished Reel is not set up on this server yet.</p>}
  </div>;
}
