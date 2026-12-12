---
title: Setup: a model you can call, and Python
category: course
tags: [setup, api key, openai_api_key, program key, models, gpt-4o-mini, rate limit, quota, python 3.12, 3.13, 3.11, gradio, audioop, node, own key, local model, ollama]
updated: 2026-12-12
---
# Setup: a model you can call, and Python

## The program OpenAI key
Interview Kickstart provides an OpenAI API key. It is in your email. If it is missing, contact IK Ops today — "my key doesn't work" was the number-one reason learners missed milestones last cohort.

Set it as the environment variable `OPENAI_API_KEY` (in your environment, never in code).

## Which models does the program key allow?
List what your key can use and pick from that list. Run:

`python -c "from openai import OpenAI; print([m.id for m in OpenAI().models.list().data if 'gpt' in m.id])"`

As of the IK note (Sep 2026) the allowed models are gpt-4o-mini, gpt-4o, text-embedding-3-small, text-embedding-3-large, text-embedding-ada-002, whisper-1, tts-1 and omni-moderation-latest. There are no image models on the program key. Today's default is gpt-4o-mini. gpt-4o and gpt-4o-mini are scheduled to retire on Jan 14, 2027, so keep the model name in `.env`, not in code.

## Can I use my own key or a local model instead?
Yes. Any model you already have access to is fine — your own OpenAI or Anthropic key, Azure, or a local model. Name the model in your README. The program key is the default so nobody has to pay.

## "Rate limit exceeded" or "Quota exceeded" during class
The program key is shared by the whole cohort, so when many learners hit the same model at once you may see these errors. Wait 5–10 minutes and try again. Your key's credit is fine. If the key is invalid (HTTP 401), test it with the one-liner above, then contact IK Ops.

## Which Python version?
Python 3.11 or 3.12 — those are the versions the reference repos are tested on (their CI matrix and Docker image use 3.12). Use a fresh virtual environment per project.

## Why does the PDF say "not 3.13"?
Python 3.13 removed the `audioop` standard-library module, which Gradio imports through `pydub` for audio. The Gradio version the reference repos pin (5.29) now installs the `audioop-lts` backport on 3.13, and the other pinned packages have 3.13 wheels (checked Dec 12, 2026). So 3.13 should install; 3.12 is simply the tested, no-surprises path. If you are already working on 3.13, there is no need to downgrade.

## Do I need Node?
Only if you follow the TypeScript SmartDesk example: Node 20 or newer.
