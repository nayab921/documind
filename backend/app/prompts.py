REWRITE_PROMPT = """Rewrite the latest user question as one standalone question.
Use the conversation history only to resolve pronouns and references.
Do not answer the question. Return only the standalone question.

History:
{history}

Latest question: {question}
"""

RAG_PROMPT = """Answer the user's question only using the provided context.
If the answer is not explicitly supported by the context, say exactly:
"I don't know based on the uploaded documents."
Do not invent names, facts, figures, dates, or citations.
Keep the answer concise and clear.

Context:
{context}

Question: {question}
"""
