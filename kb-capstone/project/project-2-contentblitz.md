---
title: Project #2 ContentBlitz — Content Marketing Agent
category: project
tags: [contentblitz, content, marketing, #2, project 2, tavily, exa, serpapi, images, dall-e, brand voice, pattern a]
updated: 2026-12-12
---
# Project #2 ContentBlitz — Content Marketing Agent

Pattern A · Capstone Notes PDF page 5 · difficulty: Medium.

## The problem
Solo creators must ship blog, LinkedIn and visuals weekly; research takes hours; each format has its own rules.

## What you build
Query router → research agent → SEO blog and LinkedIn writers; provider fallback; images optional this cohort.

## Where to start
Router, research, one writer with a brand-voice check. Skip images (not on the program key). Tavily free tier for search.

## Pick it if
You have a content or marketing idea; you enjoy prompt engineering.

## Beyond the program key
A search API: Tavily (1,000 free credits) or Exa ($10 free, no card). SerpAPI's free tier is only 250 a month.

## Images
The program key has no image models. DALL-E 2/3 and gpt-image-1 are retired. Images need your own org-verified OpenAI account or Stability's 25 free credits — or skip them, which the instructor recommends.

## Rubric emphasis
Technical 50 (multi-agent design alone 25) · content quality 30 · UX 10 · code 10.

## Watch out for
Generic output. A post that could have been written for anyone scores low on content (30 of 100). Write the brand voice as explicit rules in the writer's prompt and add a check step that rejects drafts that break them. Research needs sources from the search tool, not what the model remembers.
