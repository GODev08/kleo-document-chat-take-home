# Kleo Document Chat

A small retrieval-augmented chat application.

## Architecture

The application is a single Next.js App Router project. Uploads are ingested
synchronously: the file is extracted, split into overlapping chunks, embedded
and written to Neon Postgres with pgvector.

## Retrieval

Each question is embedded with the same model used for the chunks. The six
closest chunks belonging to the current chat are selected using exact cosine
distance. No approximate index is used because each conversation holds a single
small document.

## Citations

Citation metadata is never produced by the language model. The model selects
evidence labels, and the server resolves the filename, page number, section
title and excerpt from the database rows that retrieval returned.

## Deployment

The project targets the Vercel Hobby plan. Function request bodies are limited
to 4.5 MB, so uploads are capped at 4 MB.
