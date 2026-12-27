def first_words(text: str, n: int) -> str:
    """The first n words of text, joined by single spaces."""
    return " ".join(text.split()[:n])
