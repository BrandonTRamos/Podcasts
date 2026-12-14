"""Supply only the two native prompt answers on the runner, keeping the plugin's sign-in and shelf logic."""
from pathlib import Path
import sys

path = Path(sys.argv[1])
source = path.read_text()
for original, replacement in [
    ('alert.addAction(UIAlertAction(title: "Sign in", style: .default) { [weak alert] _ in',
     'let submit: @MainActor () -> Void = { [weak alert] in'),
    ('await self.choose(libraries)', 'libraries.first'),
    ('''            })
            host.present(alert, animated: true)''', '''            }
            alert.textFields?[0].text = "https://127.0.0.1:8123"
            alert.textFields?[1].text = "fixture"
            alert.textFields?[2].text = "synthetic"
            withExtendedLifetime(alert) { submit() }'''),
]:
    if source.count(original) != 1:
        raise SystemExit("Unexpected shelf prompt")
    source = source.replace(original, replacement)
path.write_text(source)
