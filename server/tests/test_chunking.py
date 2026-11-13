from server.app.materials import split_page_text


def test_chunking_preserves_code_lines_and_every_character():
    text=('def example():\n    value = 42\n    return value\n\n'*40)+'x'*2100
    chunks=split_page_text(text)
    assert ''.join(chunks)==text
    assert all(len(c)<=1000 for c in chunks)
    assert chunks[0].endswith('\n')
