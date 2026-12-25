"""Optional fixture authoring. The suite reads committed MP3s so codecs cannot change the identity."""
from array import array
from math import pi, sin
from pathlib import Path
from subprocess import check_output

rate = 44100


def ffmpeg(*args, data=None):
    return check_output(["ffmpeg", "-v", "error", *args], input=data)


def record(name, lines):
    pcm = array("h")
    for start, end, line in lines:
        # The same voice presents the review and the promotion. A quiet tone
        # marks active regions so syllable gaps cannot look like break edges.
        speech = array("h", ffmpeg("-f", "lavfi", "-i", f"flite=text='{line}':voice=slt",
                                   "-af", "atempo=1.2", "-ar", str(rate), "-f", "s16le", "-"))
        length = (end - start) * rate
        offset = (length - len(speech)) // 2
        assert offset > rate * .20, line
        pad = int(rate * (.20 if start in (2, 8, 15) else .12))
        tail = int(rate * (.20 if end in (5, 11) else .12))
        for i in range(length):
            tone = 600 * sin(2 * pi * (300 + start * 40) * i / rate) if pad <= i < length - tail else 0
            voice = speech[i - offset] if offset <= i < offset + len(speech) else 0
            pcm.append(int(tone + voice * .8))
    ffmpeg("-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "-", "-c:a", "libmp3lame",
           "-b:a", "64k", "-y", str(Path(__file__).with_name(name + ".mp3")), data=pcm.tobytes())


record("spots", [
    (0, 2, "Buy red now."),
    (2, 5, "Alpha. Orbit failed our test."),
    (5, 8, "Our sponsor Blue offers half off."),
    (8, 11, "Bravo. We tried it twice."),
    (11, 13, "Buy green now."),
    (13, 15, "Buy gold now."),
    (15, 18, "Charlie. The story ends."),
])
record("review", [
    (0, 2, "Delta. Our test."),
    (2, 5, "We compared Orbit with Blue."),
    (5, 8, "Echo. Both failed twice."),
    (8, 11, "The labels looked the same."),
    (11, 13, "Green broke."),
    (13, 15, "Gold broke."),
    (15, 18, "Foxtrot. No winner today."),
])
