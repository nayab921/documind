# Deploy DocuMind on Render and Vercel

This guide uses Render's free Docker web service for the API and Vercel for the
Next.js frontend. No paid plan is required. Render's free instance has 512 MB
RAM and 0.1 CPU, sleeps after 15 minutes without traffic, and uses temporary
storage. Uploaded PDFs and Chroma data can disappear after a restart or
redeploy.

The backend uses Gemini embeddings on Render to stay within the memory limit.
Local development continues to use FastEmbed by default.

## 1. Create API keys

1. Create a Groq API key for answer generation.
2. Create a Gemini API key in Google AI Studio for embeddings.
3. Keep both keys private. Add them as Render secrets in the next steps; never
   put them in the frontend or commit them to Git.

## 2. Create the Render backend

1. Sign in to Render and choose **New → Blueprint**.
2. Connect the `nayab921/documind` GitHub repository and select the `master`
   branch.
3. Render detects the root [`render.yaml`](../render.yaml) Blueprint. Review
   the service settings: it is a free Docker web service using `backend` as its
   root directory, `/api/health` as its health check, and one Uvicorn worker.
4. When prompted for values marked **sync: false**, enter:
   - `GROQ_API_KEY`: your Groq key.
   - `GEMINI_API_KEY`: your Google AI Studio key.
   - `FRONTEND_ORIGIN`: set a temporary value such as
     `http://localhost:3000`; replace it with your Vercel URL after step 3.
5. Create the Blueprint and wait for the Docker build and health check to pass.
   The build downloads FastEmbed's model for local use, while the deployed
   service selects Gemini through `EMBEDDING_PROVIDER=gemini`.
6. Copy the service URL, for example `https://documind-api.onrender.com`.
7. Check `https://YOUR-RENDER-URL/api/health` and
   `https://YOUR-RENDER-URL/docs`.

The first request after Render wakes a sleeping service can take about a
minute. Render may stop the service after 15 minutes without traffic. The free
filesystem is temporary, so document uploads and vector data are demo-only and
may reset after restarts or deploys.

## 3. Deploy the Vercel frontend

1. In Vercel, choose **Add New → Project** and import the same GitHub repository.
2. Set **Root Directory** to `frontend`.
3. Add the environment variable `NEXT_PUBLIC_API_URL` with the Render service
   URL, without a trailing slash (for example
   `https://documind-api.onrender.com`).
4. Deploy the frontend and copy its public URL.
5. Return to Render, open the backend service's **Environment** settings, and
   update `FRONTEND_ORIGIN` to the exact Vercel origin, such as
   `https://documind.vercel.app` (no trailing slash).
6. Save the change and let Render redeploy. Verify the app can upload a PDF and
   receive a cited answer.

The frontend checks `/api/health` and retries for up to 90 seconds while
displaying **“Waking up the server, please wait...”**.

## 4. Local Docker (optional)

For local Docker, set `GROQ_API_KEY` in `backend/.env` and run:

```powershell
docker compose up --build
```

Open `http://localhost:3000`. The API is at `http://localhost:8000`; Swagger is
at `http://localhost:8000/docs`. Docker defaults to FastEmbed locally.
