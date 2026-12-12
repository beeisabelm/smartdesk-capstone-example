---
title: Project #1 Finnie — AI Finance Assistant
category: project
tags: [finnie, finance, #1, project 1, alpha vantage, yfinance, streamlit, rag, quotes, pattern a]
updated: 2026-12-12
---
# Project #1 Finnie — AI Finance Assistant

Pattern A · Capstone Notes PDF page 3 · difficulty: Medium.

## The problem
Beginners want to invest, are blocked by jargon and fear; advisors do not scale; robo-advisors sell without teaching.

## What you build
A router and finance specialists (Q&A with RAG over articles you curate, portfolio analysis, live quotes, goals), Streamlit tabs, "education, not advice" disclaimers everywhere.

## Where to start
Three agents and one tab with one chart. Request the Alpha Vantage key first — it can take 24 hours to arrive. Cache every quote: the 25-calls-a-day cap was last cohort's demo killer.

## Pick it if
You have a consumer-finance idea or like data visualisation.

## Beyond the program key
Alpha Vantage (free). yfinance is for personal use and rate-limits.

## Rubric emphasis
Technical 40 · UX and UI 25 · finance domain 20 · code and docs 15; MCP server bonus 5. A quarter of the grade is the interface.

## Watch out for
Too much to build: five specialists and four tabs is a lot, so cut agents before you cut correctness. Alpha Vantage allows 25 calls a day — cache every quote or the demo breaks on the third question. The brief grades how you handle rate limits and API failures.
