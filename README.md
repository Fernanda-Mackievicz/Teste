# Hand Synth Studio

Instrumento interativo via webcam com **MediaPipe HandLandmarker**, **Web Audio API** (síntese ADSR + pitch-shift de sample) e **Web MIDI API**.

## Recursos
- Rastreamento de 21 pontos da mão com esqueleto e destaque visual nos dedos ativos.
- Filtro de histerese por frames para evitar disparos falsos.
- Escalas: **Dó Maior**, **Pentatônica Maior**, **Menor** e **Acordes (Tríades)**.
- Motores: **Synth ADSR**, **Sample + Pitch Shift** (`./assets/samples/C4.wav`) e **Web MIDI Out** com botão *Panic*.

## Como rodar localmente
```bash
python -m http.server 8080
# Abra http://localhost:8080
