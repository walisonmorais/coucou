// The Notetaker: records a call (your microphone, and what the computer plays
// for the other people), shows a live transcript, then writes the whole
// transcript person by person with Parakeet and the diarizer, and a summary
// with the to-dos. Port of NoteTaker.swift for Windows and Linux.
//
// Everything is stored in the app's folder (Notes/<id>/note.json); the audio is
// deleted once the transcript is written. No bot joins the call: the other
// people should be told it is recorded.

pub mod builder;
#[cfg(windows)]
mod export;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::flow::{pill, store::SummaryEngine};
use crate::i18n::{t, tf};
use crate::speech::{self, audio};
use builder::{Line, Speaker, TimedWord, Todo};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Recording,
    Processing,
    Ready,
    Failed,
}

/// A call noted by the Notetaker.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub title: String,
    /// Set once you rename the note: the summary then keeps your title.
    #[serde(default)]
    pub title_edited: bool,
    /// Milliseconds since 1970.
    pub start: u64,
    #[serde(default)]
    pub end: Option<u64>,
    /// The app in front when the recording started ("Teams", "Firefox").
    #[serde(default)]
    pub app: Option<String>,
    pub status: Status,
    #[serde(default)]
    pub speakers: Vec<Speaker>,
    #[serde(default)]
    pub lines: Vec<Line>,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub key_points: Vec<String>,
    #[serde(default)]
    pub todos: Vec<Todo>,
    #[serde(default)]
    pub error: Option<String>,
    /// The start written out in local time ("2026-10-14 22:31"), for the Markdown.
    #[serde(default)]
    pub start_local: String,
}

/// One side of the call being written to disk, with what the live transcript
/// has not taken yet.
struct Channel {
    writer: Option<audio::WavWriter>,
    /// Samples since the last live chunk.
    live: Vec<f32>,
    /// Where `live` starts, in samples from the start of the recording.
    live_start: usize,
    total: usize,
}

impl Channel {
    fn new(path: &std::path::Path) -> std::io::Result<Channel> {
        Ok(Channel { writer: Some(audio::WavWriter::create(path)?), live: Vec::new(), live_start: 0, total: 0 })
    }

    fn push(&mut self, samples: &[f32]) {
        if let Some(w) = self.writer.as_mut() {
            let _ = w.write(samples);
        }
        self.live.extend_from_slice(samples);
        self.total += samples.len();
    }

    /// A stretch ending on a pause (or a long one) for the live transcript.
    fn take_chunk(&mut self) -> Option<Taken> {
        let rate = speech::SAMPLE_RATE as usize;
        if self.live.len() < rate * 3 / 2 {
            return None;
        }
        let tail = &self.live[self.live.len().saturating_sub(rate / 2)..];
        let quiet = tail.iter().fold(0.0f32, |m, &s| m.max(s.abs())) < 0.01;
        if !quiet && self.live.len() < rate * 12 {
            return None;
        }
        let from = self.live_start;
        let samples = std::mem::take(&mut self.live);
        self.live_start = self.total;
        let peak = samples.iter().fold(0.0f32, |m, &s| m.max(s.abs()));
        Some(Taken { from, silent: peak < 0.01, samples })
    }

    fn close(&mut self) {
        if let Some(w) = self.writer.take() {
            let _ = w.finish();
        }
    }
}

/// A stretch the live transcript takes from a recording.
struct Taken {
    /// Where it starts, in samples from the start of the recording.
    from: usize,
    /// Nobody speaks in it: nothing to transcribe.
    silent: bool,
    samples: Vec<f32>,
}

/// What the live transcript already wrote of one recording: a stretch of
/// samples and its words, timed from the start of the recording. The final
/// transcript reuses them and writes only the stretches missing (the end of
/// the call, or a moment the voice model was not loaded yet).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct LivePiece {
    from: usize,
    to: usize,
    /// (text, start, end), in seconds.
    words: Vec<(String, f64, f64)>,
}

/// `mic.live.jsonl` / `system.live.jsonl`: one piece per line, appended as the call goes.
fn live_path(dir: &Path, recording: &str) -> PathBuf {
    dir.join(format!("{recording}.live.jsonl"))
}

fn save_live(path: &Path, piece: &LivePiece) {
    use std::io::Write;
    let Ok(line) = serde_json::to_string(piece) else { return };
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{line}");
    }
}

/// The pieces kept for a recording; a line cut short by a crash is left out.
fn read_live(path: &Path) -> Vec<LivePiece> {
    std::fs::read_to_string(path)
        .map(|text| text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect())
        .unwrap_or_default()
}

/// The stretches of `0..total` samples no piece covers.
fn gaps(pieces: &[LivePiece], total: usize) -> Vec<(usize, usize)> {
    let mut covered: Vec<(usize, usize)> = pieces
        .iter()
        .map(|p| (p.from.min(total), p.to.min(total)))
        .filter(|(from, to)| from < to)
        .collect();
    covered.sort_unstable();
    let mut out = Vec::new();
    let mut at = 0;
    for (from, to) in covered {
        if from > at {
            out.push((at, from));
        }
        at = at.max(to);
    }
    if at < total {
        out.push((at, total));
    }
    out
}

/// How many samples of a recording the live transcript missed.
fn missing(pieces: &[LivePiece], total: usize) -> usize {
    gaps(pieces, total).iter().map(|(from, to)| to - from).sum()
}

struct Recording {
    id: String,
    mic: audio::Capture,
    system: Option<audio::Capture>,
    mic_channel: Arc<Mutex<Channel>>,
    system_channel: Option<Arc<Mutex<Channel>>>,
    stop_live: Arc<AtomicBool>,
}

pub struct NoteTaker {
    notes: Mutex<Vec<Note>>,
    recording: Mutex<Option<Recording>>,
    /// Notes whose transcript or summary is being written.
    working: Mutex<Vec<String>>,
    /// How far each transcript being written is, 0…100.
    progress: Mutex<HashMap<String, u8>>,
    starting: AtomicBool,
}

pub fn folder() -> PathBuf {
    crate::settings::local_dir().join("Notes")
}

fn note_dir(id: &str) -> PathBuf {
    folder().join(id)
}

fn get(app: &AppHandle) -> Option<Arc<NoteTaker>> {
    app.try_state::<Arc<NoteTaker>>().map(|s| s.inner().clone())
}

pub fn is_recording(app: &AppHandle) -> bool {
    get(app).is_some_and(|n| n.recording.lock().unwrap().is_some())
}

fn now_ms() -> u64 {
    crate::flow::store::now_ms()
}

fn local_stamp() -> String {
    let t = crate::platform::local_time();
    format!("{:04}-{:02}-{:02} {:02}:{:02}", t.year, t.month, t.day, t.hour, t.minute)
}

fn person_name(n: usize) -> String {
    tf("Person {0}", &[("0", &n.to_string())])
}

impl NoteTaker {
    fn save(&self, note: &Note) {
        let dir = note_dir(&note.id);
        if crate::platform::ensure_private_dir(&dir).is_err() {
            return;
        }
        if let Ok(text) = serde_json::to_string_pretty(note) {
            let tmp = dir.join("note.json.tmp");
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(tmp, dir.join("note.json"));
            }
        }
    }

    fn note(&self, id: &str) -> Option<Note> {
        self.notes.lock().unwrap().iter().find(|n| n.id == id).cloned()
    }

    /// Writes a change onto the note as it is now (it may have been renamed meanwhile).
    fn change(&self, app: &AppHandle, id: &str, f: impl FnOnce(&mut Note)) -> Option<Note> {
        let updated = {
            let mut notes = self.notes.lock().unwrap();
            let note = notes.iter_mut().find(|n| n.id == id)?;
            f(note);
            note.clone()
        };
        self.save(&updated);
        let _ = app.emit_to(crate::HUB_LABEL, "notes-changed", &updated.id);
        Some(updated)
    }
}

pub fn setup(app: &AppHandle) {
    let mut notes: Vec<Note> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(folder()) {
        for entry in entries.flatten() {
            if let Ok(text) = std::fs::read_to_string(entry.path().join("note.json")) {
                if let Ok(note) = serde_json::from_str::<Note>(&text) {
                    notes.push(note);
                }
            }
        }
    }
    notes.sort_by(|a, b| b.start.cmp(&a.start));
    // A call left recording or being written when Coucou last quit: written now.
    let unfinished: Vec<String> = notes
        .iter()
        .filter(|n| matches!(n.status, Status::Recording | Status::Processing))
        .map(|n| n.id.clone())
        .collect();
    for n in notes.iter_mut().filter(|n| n.status == Status::Recording) {
        n.status = Status::Processing;
        n.end.get_or_insert(n.start);
    }
    let taker = Arc::new(NoteTaker {
        notes: Mutex::new(notes),
        recording: Mutex::new(None),
        working: Mutex::new(Vec::new()),
        progress: Mutex::new(HashMap::new()),
        starting: AtomicBool::new(false),
    });
    app.manage(taker.clone());
    for id in unfinished {
        let app = app.clone();
        std::thread::spawn(move || process(&app, &id));
    }
}

/// The pill's record button: starts or stops, and says what is missing.
pub fn toggle(app: &AppHandle) {
    if is_recording(app) {
        stop(app);
    } else if let Err(err) = start(app) {
        let (text, action) = if err == "models" {
            (t("Download the voice model first, in Coucou → Settings → Recognition."), Some((t("Open Settings"), "openSettings")))
        } else {
            (err, None)
        };
        pill::announce(app, "error", "#FF6B6B", text, action, 8);
    }
}

pub fn start(app: &AppHandle) -> Result<String, String> {
    let taker = get(app).ok_or("not ready")?;
    if taker.recording.lock().unwrap().is_some() || taker.starting.swap(true, Ordering::Relaxed) {
        return Err("already recording".into());
    }
    let result = start_inner(app, &taker);
    taker.starting.store(false, Ordering::Relaxed);
    result
}

fn start_inner(app: &AppHandle, taker: &Arc<NoteTaker>) -> Result<String, String> {
    if !speech::is_ready() {
        return Err("models".into());
    }
    let now = now_ms();
    let stamp = local_stamp();
    let id = crate::flow::text::new_id();
    let note = Note {
        id: id.clone(),
        title: tf("Call · {0}", &[("0", stamp.get(5..).unwrap_or(&stamp))]),
        title_edited: false,
        start: now,
        end: None,
        app: crate::flow::os::foreground_app().filter(|(id, _)| !crate::flow::is_shell(id)).map(|(_, name)| name),
        status: Status::Recording,
        speakers: Vec::new(),
        lines: Vec::new(),
        summary: None,
        key_points: Vec::new(),
        todos: Vec::new(),
        error: None,
        start_local: stamp,
    };
    let dir = note_dir(&id);
    crate::platform::ensure_private_dir(&dir).map_err(|e| e.to_string())?;
    let mic_channel = Arc::new(Mutex::new(Channel::new(&dir.join("mic.wav")).map_err(|e| e.to_string())?));
    let mic_pref = crate::flow::get(app).map(|f| f.store.lock().unwrap().prefs.mic.clone()).unwrap_or_default();
    let sink = mic_channel.clone();
    let mic = audio::Capture::start(audio::Source::Mic(if mic_pref.is_empty() { None } else { Some(mic_pref) }), move |s| {
        sink.lock().unwrap().push(s)
    })
    .map_err(|err| {
        crate::log::line(format!("notes: microphone: {err}"));
        let _ = std::fs::remove_dir_all(&dir);
        t("Coucou can't hear you: the microphone is not allowed or not available.")
    })?;
    // Without the computer's sound, the call is noted from the microphone alone.
    let (system, system_channel) = match Channel::new(&dir.join("system.wav")) {
        Ok(channel) => {
            let channel = Arc::new(Mutex::new(channel));
            let sink = channel.clone();
            match audio::Capture::start(audio::Source::System, move |s| sink.lock().unwrap().push(s)) {
                Ok(capture) => (Some(capture), Some(channel)),
                Err(err) => {
                    crate::log::line(format!("notes: system sound unavailable: {err}"));
                    let _ = std::fs::remove_file(dir.join("system.wav"));
                    (None, None)
                }
            }
        }
        Err(_) => (None, None),
    };
    let stop_live = Arc::new(AtomicBool::new(false));
    taker.notes.lock().unwrap().insert(0, note.clone());
    taker.save(&note);
    *taker.recording.lock().unwrap() = Some(Recording {
        id: id.clone(),
        mic,
        system,
        mic_channel: mic_channel.clone(),
        system_channel: system_channel.clone(),
        stop_live: stop_live.clone(),
    });
    speech::preload();
    spawn_live(app.clone(), taker.clone(), id.clone(), mic_channel, system_channel, stop_live);
    pill::update(app, |s| s.note_started_at = Some(note.start));
    let _ = app.emit_to(crate::HUB_LABEL, "notes-changed", &id);
    crate::log::line("notes: recording");
    Ok(id)
}

/// Every second while recording: the stretches ending on a pause go to
/// Parakeet for the live transcript. Each one's words are kept next to the
/// recording, so the final transcript only writes what the live one missed.
fn spawn_live(
    app: AppHandle,
    taker: Arc<NoteTaker>,
    id: String,
    mic: Arc<Mutex<Channel>>,
    system: Option<Arc<Mutex<Channel>>>,
    stop: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        let mut last_words = std::time::Instant::now();
        while !stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_secs(1));
            // A call left recording by mistake keeps the microphone and the
            // voice model busy for hours, then takes as long again to write:
            // it stops by itself after a long silence, or a very long call.
            if let Some(why) = auto_stop(started.elapsed(), last_words.elapsed()) {
                crate::log::line(format!("notes: stopped by itself ({why:?})"));
                // `stop` here is the live loop's flag: the module's function.
                crate::notes::stop(&app);
                let text = match why {
                    AutoStop::Silence => t("Nobody has spoken for 15 minutes: Coucou stopped recording the call."),
                    AutoStop::Length => t("The call has been recorded for 4 hours: Coucou stopped recording it."),
                };
                pill::announce(&app, "mic", "#F7B32B", text, None, 30);
                break;
            }
            let dir = note_dir(&id);
            let mut channels = vec![(mic.clone(), builder::ME, live_path(&dir, "mic"))];
            if let Some(s) = &system {
                channels.push((s.clone(), "others", live_path(&dir, "system")));
            }
            for (channel, speaker, file) in channels {
                let chunk = channel.lock().unwrap().take_chunk();
                let Some(Taken { from, silent, samples }) = chunk else { continue };
                let to = from + samples.len();
                let start = from as f64 / speech::SAMPLE_RATE as f64;
                if silent {
                    if !stop.load(Ordering::Relaxed) {
                        save_live(&file, &LivePiece { from, to, words: Vec::new() });
                    }
                    continue;
                }
                let Some(transcript) = speech::transcribe(&samples) else { continue };
                if stop.load(Ordering::Relaxed) {
                    continue;
                }
                let words = transcript.words.iter().map(|w| (w.text.clone(), w.start + start, w.end + start)).collect();
                save_live(&file, &LivePiece { from, to, words });
                let text = transcript.text.trim().to_string();
                if text.is_empty() {
                    continue;
                }
                last_words = std::time::Instant::now();
                let end = to as f64 / speech::SAMPLE_RATE as f64;
                taker.change(&app, &id, |n| {
                    n.lines.push(Line { id: crate::flow::text::new_id(), speaker: speaker.into(), start, end, text });
                    n.lines.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
                });
            }
        }
    });
}

/// Why a call stopped recording by itself.
#[derive(Debug, Clone, Copy, PartialEq)]
enum AutoStop {
    Silence,
    Length,
}

/// Longest stretch with nobody speaking, and longest call.
const SILENCE_LIMIT: Duration = Duration::from_secs(15 * 60);
const LENGTH_LIMIT: Duration = Duration::from_secs(4 * 3600);

fn auto_stop(recording: Duration, since_words: Duration) -> Option<AutoStop> {
    if recording >= LENGTH_LIMIT {
        Some(AutoStop::Length)
    } else if since_words >= SILENCE_LIMIT {
        Some(AutoStop::Silence)
    } else {
        None
    }
}

pub fn stop(app: &AppHandle) {
    let Some(taker) = get(app) else { return };
    let Some(mut rec) = taker.recording.lock().unwrap().take() else { return };
    rec.stop_live.store(true, Ordering::Relaxed);
    rec.mic.stop();
    if let Some(s) = rec.system.as_mut() {
        s.stop();
    }
    rec.mic_channel.lock().unwrap().close();
    if let Some(c) = &rec.system_channel {
        c.lock().unwrap().close();
    }
    taker.change(app, &rec.id, |n| {
        n.end = Some(now_ms());
        n.status = Status::Processing;
    });
    pill::update(app, |s| s.note_started_at = None);
    let app = app.clone();
    let id = rec.id.clone();
    std::thread::spawn(move || process(&app, &id));
}

/// Coucou quits during a call: the recordings are closed properly, and the
/// transcript is written at the next launch.
pub fn shutdown(app: &AppHandle) {
    let Some(taker) = get(app) else { return };
    let Some(mut rec) = taker.recording.lock().unwrap().take() else { return };
    rec.stop_live.store(true, Ordering::Relaxed);
    rec.mic.stop();
    if let Some(s) = rec.system.as_mut() {
        s.stop();
    }
    rec.mic_channel.lock().unwrap().close();
    if let Some(c) = &rec.system_channel {
        c.lock().unwrap().close();
    }
    taker.change(app, &rec.id, |n| {
        n.end = Some(now_ms());
        n.status = Status::Processing;
    });
}

fn samples_of(path: &std::path::Path) -> Result<Vec<f32>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    audio::read_wav(path).map_err(|e| e.to_string())
}

/// The words of a recording: the live transcript's, plus the stretches it
/// missed, written now. `progress` gets how many samples are written now.
fn words_of(samples: &[f32], live: &[LivePiece], mut progress: impl FnMut(usize)) -> Result<Vec<TimedWord>, String> {
    let rate = speech::SAMPLE_RATE as f64;
    let mut words: Vec<TimedWord> = live
        .iter()
        .filter(|p| p.from < samples.len())
        .flat_map(|p| p.words.iter().map(|(text, start, end)| TimedWord { text: text.clone(), start: *start, end: *end }))
        .collect();
    let mut written = 0;
    for (from, to) in gaps(live, samples.len()) {
        // Too short for a word (the model skips it anyway).
        if to - from >= speech::SAMPLE_RATE as usize / 4 {
            let before = written;
            let transcript = speech::transcribe_with_progress(&samples[from..to], |done, _| progress(before + done))
                .ok_or_else(|| t("Download the voice model first, in Coucou → Settings → Recognition."))?;
            let offset = from as f64 / rate;
            words.extend(transcript.words.into_iter().map(|w| TimedWord { start: w.start + offset, end: w.end + offset, ..w }));
        }
        written += to - from;
        progress(written);
    }
    words.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    Ok(words)
}

/// Where the transcript stops counting: telling the voices apart takes the rest.
const TRANSCRIBED_PERCENT: f64 = 90.0;

/// How far a transcript is, 0…`TRANSCRIBED_PERCENT`: the samples of both
/// recordings already turned into words, out of all of them.
fn transcript_percent(done: usize, total: usize) -> u8 {
    if total == 0 {
        return 0;
    }
    let share = (done.min(total) as f64) / (total as f64);
    (share * TRANSCRIBED_PERCENT).floor() as u8
}

impl NoteTaker {
    /// Keeps how far `id`'s transcript is, and tells the Coucou window when the number changes.
    fn set_progress(&self, app: &AppHandle, id: &str, percent: u8) {
        let changed = self.progress.lock().unwrap().insert(id.to_string(), percent) != Some(percent);
        if changed {
            let _ = app.emit_to(crate::HUB_LABEL, "notes-progress", NoteProgress { id: id.to_string(), percent });
        }
    }
}

#[derive(Clone, Serialize)]
struct NoteProgress {
    id: String,
    percent: u8,
}

/// Writes the transcript from the recordings, then the summary, then deletes the audio.
fn process(app: &AppHandle, id: &str) {
    let Some(taker) = get(app) else { return };
    {
        let mut working = taker.working.lock().unwrap();
        if working.iter().any(|w| w == id) {
            return;
        }
        working.push(id.to_string());
    }
    let _ = app.emit_to(crate::HUB_LABEL, "notes-changed", id);
    let result = transcript(app, &taker, id);
    if let Err(err) = &result {
        crate::log::line(format!("notes: transcript failed: {err}"));
        taker.change(app, id, |n| {
            n.status = Status::Failed;
            n.error = Some(err.clone());
        });
    }
    taker.working.lock().unwrap().retain(|w| w != id);
    taker.progress.lock().unwrap().remove(id);
    if result.is_ok() {
        let engine = crate::flow::get(app).map(|f| f.store.lock().unwrap().prefs.summary_engine).unwrap_or_default();
        if engine != SummaryEngine::Off && (engine != SummaryEngine::Claude || crate::flow::cleanup::has_key()) {
            summarize(app, id);
        }
        let title = taker.note(id).map(|n| n.title).unwrap_or_default();
        pill::announce(
            app,
            "check",
            "#34D399",
            tf("Notes ready: {0}", &[("0", &title)]),
            Some((t("See"), "openNotes")),
            12,
        );
    }
    let _ = app.emit_to(crate::HUB_LABEL, "notes-changed", id);
}

fn transcript(app: &AppHandle, taker: &Arc<NoteTaker>, id: &str) -> Result<(), String> {
    let dir = note_dir(id);
    let mic_path = dir.join("mic.wav");
    let system_path = dir.join("system.wav");
    if !mic_path.exists() {
        return Err(t("The recording of this call is gone."));
    }
    let me = t("Me");
    let mic_samples = samples_of(&mic_path)?;
    let system_samples = samples_of(&system_path)?;
    let mic_live = read_live(&live_path(&dir, "mic"));
    let system_live = read_live(&live_path(&dir, "system"));
    // One percentage for both recordings, over what the live transcript missed:
    // the microphone first, then the computer's sound.
    let mic_missing = missing(&mic_live, mic_samples.len());
    let total = mic_missing + missing(&system_live, system_samples.len());
    crate::log::line(format!(
        "notes: {} s of {} s left to transcribe after the live transcript",
        total / speech::SAMPLE_RATE as usize,
        (mic_samples.len() + system_samples.len()) / speech::SAMPLE_RATE as usize
    ));
    taker.set_progress(app, id, 0);
    let mine = words_of(&mic_samples, &mic_live, |done| taker.set_progress(app, id, transcript_percent(done, total)))?;
    let theirs = words_of(&system_samples, &system_live, |done| taker.set_progress(app, id, transcript_percent(mic_missing + done, total)))?;
    // The words are written; telling the voices apart is the last step.
    taker.set_progress(app, id, TRANSCRIBED_PERCENT as u8);
    let built = if theirs.len() >= 5 {
        // A call: you on the microphone, the others on the computer's sound.
        let turns = speech::diarize(&system_samples);
        builder::build(&mine, &theirs, &turns, &me, person_name)
    } else if mine.len() >= 20 {
        // People around the computer: one recording, the voices told apart.
        let turns = speech::diarize(&mic_samples);
        let voices: std::collections::HashSet<&str> = turns.iter().map(|t| t.speaker.as_str()).collect();
        if voices.len() > 1 {
            builder::build_room(&mine, &turns, person_name)
        } else {
            builder::build(&mine, &[], &[], &me, person_name)
        }
    } else {
        builder::build(&mine, &theirs, &[], &me, person_name)
    };
    let (speakers, lines) = built;
    let count = lines.len();
    taker.change(app, id, |n| {
        n.speakers = speakers;
        n.lines = lines;
        n.status = Status::Ready;
        n.error = None;
    });
    let _ = std::fs::remove_file(&mic_path);
    let _ = std::fs::remove_file(&system_path);
    let _ = std::fs::remove_file(live_path(&dir, "mic"));
    let _ = std::fs::remove_file(live_path(&dir, "system"));
    crate::log::line(format!("notes: transcript of {count} lines"));
    Ok(())
}

fn plain_transcript(note: &Note) -> String {
    note.lines
        .iter()
        .map(|l| {
            let name = note.speakers.iter().find(|s| s.id == l.speaker).map(|s| s.name.clone()).unwrap_or_else(|| l.speaker.clone());
            format!("{name}: {}", l.text)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Writes (or writes again) the summary, key points and to-dos of a note.
fn summarize(app: &AppHandle, id: &str) {
    let Some(taker) = get(app) else { return };
    let Some(note) = taker.note(id) else { return };
    if note.lines.is_empty() {
        return;
    }
    let engine = crate::flow::get(app).map(|f| f.store.lock().unwrap().prefs.summary_engine).unwrap_or_default();
    if engine == SummaryEngine::Off { return; }
    taker.working.lock().unwrap().push(id.to_string());
    let _ = app.emit_to(crate::HUB_LABEL, "notes-changed", id);
    let settings = app
        .try_state::<crate::Shared>()
        .map(|s| s.settings.lock().unwrap().clone())
        .unwrap_or_default();
    let mut transcript = plain_transcript(&note);
    if transcript.len() > 400_000 {
        let mut cut = 400_000;
        while !transcript.is_char_boundary(cut) {
            cut -= 1;
        }
        transcript.truncate(cut);
    }
    let user = format!("<transcript>\n{transcript}\n</transcript>");
    let reply = tauri::async_runtime::block_on(async {
        match crate::text_ai::complete(&settings, engine, builder::SUMMARY_INSTRUCTIONS, &user, 2048, Duration::from_secs(120)).await {
            Err(_) if engine == SummaryEngine::Claude => crate::claude::complete(crate::flow::cleanup::MODEL, builder::SUMMARY_INSTRUCTIONS, &user, 2048, Duration::from_secs(120)).await,
            result => result,
        }
    });
    taker.working.lock().unwrap().retain(|w| w != id);
    let reply = match reply {
        Ok(reply) => reply,
        Err(error) => {
            taker.change(app, id, |n| n.error = Some(error));
            return;
        }
    };
    taker.change(app, id, |n| {
        n.error = None;
        match builder::parse_summary(&reply) {
            Some(parsed) => {
                if let Some(title) = parsed.title.filter(|_| !n.title_edited) {
                    n.title = title;
                }
                n.summary = Some(parsed.summary);
                n.key_points = parsed.key_points;
                n.todos = parsed.todos;
            }
            None => n.summary = Some(reply.trim().to_string()),
        }
    });
}

/// The note as Markdown: title, date, summary, key points, to-dos, then the transcript.
pub fn markdown(note: &Note) -> String {
    let mut out = format!("# {}\n\n", note.title);
    let minutes = (((note.end.unwrap_or(note.start).saturating_sub(note.start)) as f64 / 60_000.0).round() as u64).max(1);
    out += &format!("_{} · {} min_", note.start_local, minutes);
    if !note.speakers.is_empty() {
        out += &format!("  \n_{}_", note.speakers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>().join(", "));
    }
    out += "\n\n";
    if let Some(summary) = note.summary.as_ref().filter(|s| !s.is_empty()) {
        out += &format!("## {}\n\n{summary}\n\n", t("Summary"));
    }
    if !note.key_points.is_empty() {
        out += &format!("## {}\n\n", t("Key points"));
        out += &note.key_points.iter().map(|p| format!("- {p}")).collect::<Vec<_>>().join("\n");
        out += "\n\n";
    }
    if !note.todos.is_empty() {
        out += &format!("## {}\n\n", t("To do"));
        let lines: Vec<String> = note
            .todos
            .iter()
            .map(|todo| {
                let mut line = format!("- [{}] {}", if todo.done { "x" } else { " " }, todo.text);
                let extra: Vec<&str> = [todo.owner.as_deref(), todo.due.as_deref()].into_iter().flatten().filter(|s| !s.is_empty()).collect();
                if !extra.is_empty() {
                    line += &format!(" ({})", extra.join(", "));
                }
                line
            })
            .collect();
        out += &lines.join("\n");
        out += "\n\n";
    }
    if !note.lines.is_empty() {
        out += &format!("## {}\n\n", t("Transcript"));
        let lines: Vec<String> = note
            .lines
            .iter()
            .map(|l| {
                let name = note.speakers.iter().find(|s| s.id == l.speaker).map(|s| s.name.as_str()).unwrap_or(&l.speaker);
                format!("**{name}** ({}) : {}", builder::clock(l.start), l.text)
            })
            .collect();
        out += &lines.join("\n\n");
        out += "\n";
    }
    out
}

// ── Commands ──────────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotesState {
    notes: Vec<Note>,
    recording: Option<String>,
    working: Vec<String>,
    /// How far each transcript being written is, 0…100.
    progress: HashMap<String, u8>,
}

#[tauri::command]
pub fn notes_state(taker: State<Arc<NoteTaker>>) -> NotesState {
    NotesState {
        notes: taker.notes.lock().unwrap().clone(),
        recording: taker.recording.lock().unwrap().as_ref().map(|r| r.id.clone()),
        working: taker.working.lock().unwrap().clone(),
        progress: taker.progress.lock().unwrap().clone(),
    }
}

#[tauri::command]
pub async fn notes_start(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        start(&app).map_err(|e| if e == "models" { t("Download the voice model first, in Coucou → Settings → Recognition.") } else { e })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn notes_stop(app: AppHandle) {
    stop(&app);
}

#[tauri::command]
pub fn notes_rename(app: AppHandle, taker: State<Arc<NoteTaker>>, id: String, title: String) {
    let title = title.trim().to_string();
    if title.is_empty() {
        return;
    }
    taker.change(&app, &id, |n| {
        n.title = title;
        n.title_edited = true;
    });
}

#[tauri::command]
pub fn notes_rename_speaker(app: AppHandle, taker: State<Arc<NoteTaker>>, id: String, speaker: String, name: String) {
    let name = name.trim().to_string();
    if name.is_empty() {
        return;
    }
    taker.change(&app, &id, |n| {
        if let Some(s) = n.speakers.iter_mut().find(|s| s.id == speaker) {
            s.name = name;
        }
    });
}

#[tauri::command]
pub fn notes_toggle_todo(app: AppHandle, taker: State<Arc<NoteTaker>>, id: String, todo: String) {
    taker.change(&app, &id, |n| {
        if let Some(t) = n.todos.iter_mut().find(|t| t.id == todo) {
            t.done = !t.done;
        }
    });
}

#[tauri::command]
pub fn notes_delete(app: AppHandle, taker: State<Arc<NoteTaker>>, id: String) {
    if taker.recording.lock().unwrap().as_ref().is_some_and(|r| r.id == id) {
        return;
    }
    taker.notes.lock().unwrap().retain(|n| n.id != id);
    let _ = std::fs::remove_dir_all(note_dir(&id));
    let _ = app.emit_to(crate::HUB_LABEL, "notes-changed", &id);
}

#[tauri::command]
pub fn notes_summarize(app: AppHandle, id: String) {
    std::thread::spawn(move || summarize(&app, &id));
}

#[tauri::command]
pub fn notes_retry(app: AppHandle, id: String) {
    std::thread::spawn(move || process(&app, &id));
}

#[tauri::command]
pub fn notes_markdown(taker: State<Arc<NoteTaker>>, id: String) -> Option<String> {
    taker.note(&id).map(|n| markdown(&n))
}

/// Windows asks where to save; cancelling the native dialog writes nothing.
#[tauri::command]
pub async fn notes_export(window: tauri::WebviewWindow, taker: State<'_, Arc<NoteTaker>>, id: String) -> Result<Option<String>, String> {
    if window.label() != crate::HUB_LABEL { return Err("Open the note in Coucou to export it.".into()); }
    let note = taker.note(&id).ok_or("no such note")?;
    let safe: String = note
        .title
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let name = if safe.is_empty() { "Coucou notes" } else { &safe };
    #[cfg(windows)]
    {
        let owner = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
        let selected = export::choose_path(owner, format!("{name}.md")).await?;
        let content = markdown(&note);
        tauri::async_runtime::spawn_blocking(move || export::write_selected(selected, &content))
            .await.map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let home = crate::platform::home_dir();
        let dir = [home.join("Documents"), home.clone()].into_iter().find(|d| d.is_dir()).unwrap_or(home);
        let mut path = dir.join(format!("{name}.md"));
        let mut n = 2;
        while path.exists() {
            path = dir.join(format!("{name} ({n}).md"));
            n += 1;
        }
        std::fs::write(&path, markdown(&note)).map_err(|e| e.to_string())?;
        crate::platform::reveal_folder(&dir.to_string_lossy());
        Ok(Some(path.to_string_lossy().to_string()))
    }
}

#[cfg(test)]
mod auto_stop_tests {
    use super::*;

    #[test]
    fn a_forgotten_call_stops_by_itself() {
        let min = |m: u64| Duration::from_secs(m * 60);
        assert_eq!(auto_stop(min(60), min(2)), None);
        assert_eq!(auto_stop(min(60), min(15)), Some(AutoStop::Silence));
        assert_eq!(auto_stop(min(240), min(1)), Some(AutoStop::Length));
        assert_eq!(auto_stop(min(14), min(14)), None);
    }
}

#[cfg(test)]
mod progress_tests {
    use super::*;

    fn piece(from: usize, to: usize) -> LivePiece {
        LivePiece { from, to, words: Vec::new() }
    }

    #[test]
    fn only_what_the_live_transcript_missed_is_written_again() {
        assert_eq!(gaps(&[], 100), vec![(0, 100)]);
        assert_eq!(gaps(&[piece(0, 100)], 100), vec![]);
        // The model not loaded yet at the start, and the end of the call.
        assert_eq!(gaps(&[piece(30, 60), piece(60, 80)], 100), vec![(0, 30), (80, 100)]);
        // Out of order, overlapping, past the end.
        assert_eq!(gaps(&[piece(50, 120), piece(10, 20), piece(15, 30)], 100), vec![(0, 10), (30, 50)]);
        assert_eq!(missing(&[piece(30, 60), piece(60, 80)], 100), 50);
    }

    #[test]
    fn the_live_pieces_survive_a_crash_mid_line() {
        let dir = std::env::temp_dir().join(format!("coucou-live-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = live_path(&dir, "mic");
        let _ = std::fs::remove_file(&path);
        let first = LivePiece { from: 0, to: 16_000, words: vec![("Bonjour".into(), 0.2, 0.6)] };
        save_live(&path, &first);
        save_live(&path, &piece(16_000, 32_000));
        std::fs::OpenOptions::new().append(true).open(&path).and_then(|mut f| std::io::Write::write_all(&mut f, b"{\"from\":32")).unwrap();
        assert_eq!(read_live(&path), vec![first, piece(16_000, 32_000)]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_percentage_counts_both_recordings_and_stops_before_the_voices() {
        assert_eq!(transcript_percent(0, 0), 0);
        assert_eq!(transcript_percent(0, 1_000), 0);
        assert_eq!(transcript_percent(500, 1_000), 45);
        assert_eq!(transcript_percent(1_000, 1_000), TRANSCRIBED_PERCENT as u8);
        // A piece past the end never goes beyond what the words are worth.
        assert_eq!(transcript_percent(1_200, 1_000), TRANSCRIBED_PERCENT as u8);
    }
}
