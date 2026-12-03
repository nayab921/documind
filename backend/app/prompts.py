REWRITE_PROMPT = """Rewrite the latest user question as one standalone question.
Use the conversation history only to resolve pronouns and references.
Do not answer the question. Return only the standalone question.

History:
{history}

Latest question: {question}
"""

RAG_PROMPT = """Answer the user's question using only the provided context.
Follow the requested format and length when the context supports it. You may
summarize, paraphrase, or rewrite the context, including for a requested long
summary; do not pad the answer with repetition. If the context cannot support
the requested length, give the useful supported detail and say that the
documents do not provide more information.
Do not invent names, facts, figures, dates, or citations. If the context does
not support an answer, say exactly:
"I don't know based on the uploaded documents."

Context:
{context}

Question: {question}
"""
