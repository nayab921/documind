# Deployment

## Backend: Hugging Face Spaces

1. Create a GitHub account and sign in to Hugging Face.
2. Open **New Space**, select **Docker**, choose a free CPU tier, and set the SDK to **Docker**.
3. Connect or push this repository. Set the Space root to `backend`, or configure the repository so `backend/Dockerfile` is used.
4. In the Space **Settings → Variables and secrets**, add `GROQ_API_KEY` as a secret.
5. Optionally add `GROQ_MODEL=llama-3.1-8b-instant`, `FRONTEND_ORIGIN=https://your-vercel-app.vercel.app`, and the embedding/size settings.
6. Wait for the Space build to finish, then open `https://YOUR-SPACE.hf.space/docs`.
7. Free Spaces may sleep, and the `/data` storage is not guaranteed to persist across rebuilds or provider maintenance.

## Frontend: Vercel

1. Import the GitHub repository in Vercel.
2. Set the project root directory to `frontend`.
3. Add `NEXT_PUBLIC_API_URL=https://YOUR-SPACE.hf.space`.
4. Deploy the project.
5. Copy the Vercel URL and set the backend `FRONTEND_ORIGIN` secret to that exact URL.
6. Update or restart the Hugging Face backend so the CORS allowlist changes.

## Local Docker

Create `backend/.env`, then run:

```powershell
docker compose up --build
```

Open `http://localhost:3000`. The backend is available at `http://localhost:8000` and Swagger at `http://localhost:8000/docs`.
