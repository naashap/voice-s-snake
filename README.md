# Voice Snake — /s/ Biofeedback Game

A kid-friendly Snake game controlled by producing a **correct /s/** sound. Built with vanilla HTML/CSS/JS and the Web Audio API.

## How it works (audio logic)
- The mic signal is analyzed in real time (FFT).
- We compare energy in frequency bands:
  - **4–8 kHz** (typical for a correct [s]) vs **2–4 kHz** (more common in interdental /s/).
- We also compute the **spectral centroid** (the "center of mass" of the spectrum).
- Heuristics (adjustable in `CONFIG` in `main.js`):
  - **Correct /s/** when high-band energy is strong, it's louder than mid-band by ≥ 5 dB, and the centroid ≥ 4 kHz.
  - **Interdental /s/** when mid-band dominates and centroid ≤ 3.8 kHz.
  - **Other** otherwise.
  - **Silence** when total level ≈ ambient.
- On **Start**, the app performs a short ambient calibration (~1s) to set a personal silence baseline.

> These are simple, explainable rules intended for therapy games; they are not a medical device. Tune band edges and thresholds per your room/mic/children.

## Game rules
- Snake **moves only** while a correct /s/ is detected.
- **Continuous /s/** (≥ ~220 ms) → smooth movement each tick.
- **Short /s/ bursts** (≤ ~120 ms) → one-step "jump".
- **Arrow keys/buttons work only** when a correct /s/ is currently detected.
- Snake keeps its last direction when sound stops.
- Eat food for **+5 points** and growth. Wrap-around edges. Self-hit ends the game.

## Files
- `index.html` – UI layout (score, canvas, mic status, arrows, Start button)
- `style.css` – colors and layout (big touch targets)
- `main.js` – game + audio detection (well-commented)
- `README.md` – this file

## Run locally
1. **Use HTTPS** (browsers require mic access over HTTPS). Easiest: use a small local server.
   - **Option A (Python 3)**: open a terminal in the folder and run  
     `python -m http.server 8000`  
     then open <https://localhost:8000> (you’ll get HTTP; for HTTPS use tools like `mkcert` or just deploy to Netlify/GitHub Pages below).
   - **Option B (VS Code Live Server extension)**: serves on `https://` automatically on some systems.
2. Open `index.html` in a browser (Chrome or Edge recommended; Safari/iOS supported). Click **Start** and allow mic.

## Deploy for free (HTTPS)
- **Netlify**: drag-and-drop the folder or connect a repo. Auto-HTTPS works.
- **GitHub Pages**: push the files, enable Pages, and your site will be on HTTPS.

## Accessibility & child-friendly design
- Large buttons (64–72px) and high contrast.
- ARIA labels for screen readers.
- Minimal text and a big, clean play surface.

## Platform choice & rationale
We use **vanilla Web technologies** (HTML5 Canvas + Web Audio API):
- **Cross-platform**: works on desktops, Chromebooks, tablets, iPads, and Android phones.
- **Zero install**: runs in any modern browser.
- **HTTPS mic access**: supported by Netlify/GitHub Pages out of the box.
- **Maintainable & portable**: no frameworks or build steps; easy to share with clinics and parents.

## Tuning tips
- If many kids are flagged as interdental, lower `centroidInterdentalMaxHz` or widen `interdentalBandHz` slightly.
- If correct /s/ isn’t detected, reduce `hfVsMfDbGapForCorrect` from 5 dB to 3 dB, or reduce `minCorrectBandDb` to -50 dB.
- Classifier status dot colors: **green**=correct, **yellow**=interdental, **red**=other, **black**=silence.

## Troubleshooting
- **Mic permission blocked**: Site must be on **HTTPS**. Click the lock icon → allow microphone.
- **Nothing moves**: Confirm you see the dot turn **green** while producing a long /ssssss/. Check thresholds in `CONFIG`.
- **Choppy movement**: Increase `continuousWindowMs` from 220 → 300 for smoother motion.
- **Safari iOS**: You must tap **Start** (a user gesture) before audio resumes.

## Safety note
This is a learning/therapy-support tool, not a diagnostic device. Always use professional judgment in therapy sessions.
