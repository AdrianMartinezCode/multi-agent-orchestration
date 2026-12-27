from textkit import first_words


def test_keeps_the_first_n_words():
    assert first_words("a b c d", 2) == "a b"
