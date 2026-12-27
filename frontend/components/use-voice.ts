"use client";

import { useEffect, useRef, useState } from "react";

interface Recognition {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function useVoice(addTranscript: (transcript: string) => void) {
  const [support, setSupport] = useState({ input: false, output: false });
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const current = useRef<Recognition | null>(null);

  useEffect(() => {
    const { SpeechRecognition, webkitSpeechRecognition } = window as SpeechWindow;
    setSupport({
      input: Boolean(SpeechRecognition || webkitSpeechRecognition),
      output: Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance),
    });
    return () => {
      const recognition = current.current;
      if (recognition) {
        recognition.onresult = recognition.onerror = recognition.onend = null;
        recognition.abort();
      }
      window.speechSynthesis?.cancel();
    };
  }, []);

  function toggleListening() {
    if (current.current) {
      current.current.stop();
      return;
    }
    const speech = window as SpeechWindow;
    const Engine = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
    if (!Engine) return;
    setVoiceError("");
    window.speechSynthesis?.cancel();
    const recognition = new Engine();
    current.current = recognition;
    recognition.lang = "en-IN";
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results, (result) => result[0]?.transcript ?? "").join(" ").trim();
      if (transcript) addTranscript(transcript);
    };
    recognition.onerror = ({ error }) => {
      if (error !== "aborted") setVoiceError(error === "not-allowed" ? "Microphone access wasn’t granted." : "Couldn’t hear that. Try again or type your request.");
    };
    recognition.onend = () => {
      current.current = null;
      setListening(false);
    };
    try {
      recognition.start();
      setListening(true);
    } catch {
      current.current = null;
      setVoiceError("Microphone unavailable. You can still type your request.");
    }
  }

  function toggleSpeech(latestReply: string) {
    setVoiceError("");
    setSpeakReplies(!speakReplies);
    if (speakReplies) window.speechSynthesis.cancel();
    else playSpeech(latestReply);
  }

  function playSpeech(text: string) {
    const spoken = text.replace(/[*`#]/g, "").trim().slice(0, 700);
    if (!support.output || !spoken || current.current) return;
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(spoken);
    const voices = synth.getVoices();
    const voice = voices.find(({ lang }) => lang.toLowerCase() === "en-in")
      ?? voices.find(({ lang }) => /^en(?:-|$)/i.test(lang));
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.onerror = ({ error }) => {
      if (error === "canceled" || error === "interrupted") return;
      setSpeakReplies(false);
      setVoiceError("Couldn’t play this reply. Check your browser’s speech settings and try again.");
    };
    synth.cancel();
    synth.speak(utterance);
  }

  function speak(text: string) {
    if (speakReplies) playSpeech(text);
  }

  return { support, listening, voiceError, toggleListening, speakReplies, toggleSpeech, speak };
}
