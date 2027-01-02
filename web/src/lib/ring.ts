import { useEffect, useState } from 'react';

const NOTES = [659.25, 830.61, 987.77];
const LENGTH = 0.9;

export function ring() {
  try {
    const audio = new AudioContext();
    for (const [index, note] of NOTES.entries()) {
      const start = audio.currentTime + index * 0.22;
      const sound = audio.createOscillator();
      const volume = audio.createGain();
      sound.frequency.value = note;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.18, start + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, start + LENGTH);
      sound.connect(volume).connect(audio.destination);
      sound.start(start);
      sound.stop(start + LENGTH);
    }
    setTimeout(() => void audio.close(), (NOTES.length + LENGTH) * 1_000);
  } catch {
    return;
  }
}

// Browsers keep a page silent until the person touches it.
export function useSoundPermission() {
  const [isAllowed, setIsAllowed] = useState(() => navigator.userActivation?.hasBeenActive ?? true);

  useEffect(() => {
    if (isAllowed) return;
    const allow = () => setIsAllowed(true);
    const gestures = ['pointerup', 'keydown'] as const;
    for (const gesture of gestures) window.addEventListener(gesture, allow);
    return () => {
      for (const gesture of gestures) window.removeEventListener(gesture, allow);
    };
  }, [isAllowed]);

  return isAllowed;
}
