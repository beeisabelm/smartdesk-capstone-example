---
title: Project #3 Call Center Intelligence
category: project
tags: [call center, #3, project 3, whisper, whisper-1, ffmpeg, pii, redaction, qa score, deterministic, pattern b, audio, faster-whisper]
updated: 2026-12-12
---
# Project #3 Call Center Intelligence

Pattern B · Capstone Notes PDF page 6 · difficulty: Hard.

## The problem
5,000 calls a day, under 5% reviewed, reviewers agree 40–60% of the time, findings arrive days late, no audit trail.

## What you build
Audio → transcription → PII redaction → summary → QA score recomputed in code → report; a typed state machine; a large test suite; a tabbed UI.

## Where to start
Five stages, JSON out, tests on redaction, routing and scoring. Transcription: local Whisper (tiny) plus ffmpeg, or hosted whisper-1 on the program key. Say which you chose in your README.

## Transcription options
Local faster-whisper with `WHISPER_MODEL_SIZE=tiny` (the first run downloads 1–3 GB of weights; needs ffmpeg; large-v3 on CPU takes 25+ minutes per call, so never). Or hosted whisper-1, which is on the program key: no install, mp3/wav up to 25 MB. The brief's audio marks assume the local model.

## Pick it if
You work near regulated or voice products and want the production-engineering story.

## Rubric emphasis
Orchestration 20 · LLM and prompting 20 · audio 15 · security 15 · reports 10 · tests 10 · code and deploy 10. The multi-provider factory (three providers via one environment variable) sits inside the LLM 20% and must be built even if you demo on one provider.

## Why must the QA score be computed in code?
The brief requires it: the model grades the five dimensions (Professionalism 15%, Empathy 20%, Resolution 30%, Compliance 20%, Clarity 15%) and your code applies the weights. The Capstone Notes PDF (page 7) says the overall score is "always recomputed deterministically in Python — the LLM's score is discarded as a guardrail against scoring drift". The same call must always get the same score; a model's arithmetic is not reproducible, and the audit story depends on it.

## Watch out for
The spec is big and the pipeline has to be testable. Mock the model and Whisper so your tests run in seconds. Never send raw PII to the model; validate audio by content, not file extension; load Whisper once, not per request. The brief's provider models gemini-2.0-flash and Groq's llama-3.3-70b are retired — use current IDs.
