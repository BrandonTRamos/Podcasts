"""Private-library upgrade fixtures for a fresh disposable simulator only."""
import base64
import hashlib
import json
from pathlib import Path
import sys
import time
import uuid
import wave

mode, path, *args = sys.argv[1:]
root = Path(path)
if mode == 'runtime':
    devices = json.loads(root.read_text())
    for runtime in sorted(devices['runtimes'], key=lambda r: r['version'], reverse=True):
        if not runtime['isAvailable'] or '.SimRuntime.iOS-' not in runtime['identifier']:
            continue
        if int(runtime['version'].split('.')[0]) < 27:
            continue
        candidates = runtime.get('supportedDeviceTypes') or [
            dict(name=d['name'], identifier=d['deviceTypeIdentifier'])
            for d in devices['devices'].get(runtime['identifier'], []) if d['isAvailable']
        ]
        for device in candidates:
            if device['name'].startswith('iPhone') and 'Duo' not in device['name']:
                print(runtime['identifier'], device['identifier'])
                sys.exit(0)
    sys.exit('No compatible iPhone simulator runtime')

if mode == 'isolate':
    source = root / 'TokenItem.swift'
    text = source.read_text()
    start = text.index('    static let phone = Keychain(')
    end = text.index('\n}', start)
    fixture = Path(__file__).with_name('storage.swift').read_text()
    source.write_text(text[:start] + fixture + text[end:])
    # Substitute the authenticated HTTP exchange only. Keep native subject decoding and admission intact.
    source = root / 'LibraryPlugin.swift'
    text = source.read_text()
    start = text.index('        guard let file = Bundle.main.url')
    end = text.index('        return result.data.legacyOwner', start)
    answers = []
    for name in ['cedar', 'birch']:
        payload = json.dumps(dict(sub=name, token_use='access'), separators=(',', ':'))
        token = 'fixture.' + base64.b64encode(payload.encode()).decode() + '.local'
        answers.append(f'        case "{token}": original = {str(name == "cedar").lower()}')
        if name == 'cedar':
            answers.append(f'        case "{token[:-5]}rotated": original = false')
    exchange = ['        let original: Bool', '        switch token {', *answers,
                '        default: throw LibraryFiles.Conflict.ownership', '        }', '']
    text = text[:start] + '\n'.join(exchange) + text[end:]
    text = text.replace('return result.data.legacyOwner', 'return original')
    if 'session.data(' in text:
        sys.exit('Unexpected native entitlement request')
    source.write_text(text)
    for swift in root.rglob('*.swift'):
        if any(call in swift.read_text() for call in ('SecItemCopyMatching(', 'SecItemAdd(', 'SecItemUpdate(', 'SecItemDelete(')):
            sys.exit('Unexpected Keychain call')
    sys.exit(0)

support = root / 'Library/Application Support'
if mode == 'seed':
    folder = support / 'Downloads'
    folder.mkdir(parents=True)
    name = str(uuid.uuid4())
    media = folder / (name + '.wav')
    with wave.open(str(media), 'wb') as clip:
        clip.setparams((1, 2, 8000, 0, 'NONE', ''))
        clip.writeframes(bytes(16000))
    episode = dict(id='trail', podcastId='cedar', title='Cedar only', durationSeconds=1,
                   publishedAt=None, enclosureUrl=media.as_uri(), transcriptKind=None)
    wanted = dict(episode='trail', details=base64.b64encode(json.dumps(episode).encode()).decode(), address=media.as_uri())
    download = dict(wanted=wanted, name=name, attempt=str(uuid.uuid4()), state='downloaded',
                    bytes=media.stat().st_size, file=media.name)
    (folder / 'downloads.json').write_text(json.dumps([download]))
    journal = json.dumps(dict(kind='position', id='pending', episodeId='trail', podcastId='cedar',
                              position=0.5, at=1700000000000, future=True)) + '\n'
    # Termination between copying the journal and writing the ownership marker.
    copied = support / 'Listeners' / hashlib.sha256(b'cedar').hexdigest()
    copied.mkdir(parents=True)
    for directory in [support, copied]:
        (directory / 'listening-changes.jsonl').write_text(journal)
    sys.exit(0)

if mode == 'await':
    marker = support / 'fixture-result'
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        if marker.exists():
            result = marker.read_text()
            marker.unlink()
            if result != args[0]:
                sys.exit('Unexpected or failed simulator case')
            print('Passed:', result)
            sys.exit(0)
        time.sleep(0.25)
    sys.exit('Simulator did not report all cases')
sys.exit('Unknown mode')
