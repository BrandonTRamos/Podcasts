// TEMPORARY. Presses the test screen's own buttons in a simulator.
void (async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (find) => {
    for (;;) {
      const found = find()
      if (found) return found
      await wait(200)
    }
  }
  const button = (name) => [...document.querySelectorAll('button')].find((each) => each.textContent.trim() === name && !each.disabled)
  const click = async (name) => (await until(() => button(name))).click()
  const type = async (name, value) => {
    const label = await until(() => [...document.querySelectorAll('label')].find((each) => each.textContent.trim().startsWith(name)))
    const input = label.querySelector('input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  if (location.search !== '?audio-test') {
    await click('Audio test')
    return
  }
  if (localStorage.getItem('autopilot') === 'relaunched') {
    await wait(6000)
    await click('Copy everything')
    document.querySelector('#audio-spike-results').scrollIntoView()
    return
  }
  localStorage.setItem('autopilot', 'relaunched')
  await type('First item: address', 'http://127.0.0.1:8123/first.m4a')
  await type('Second item: address', 'http://127.0.0.1:8123/second.m4a')
  await type('Minutes of the first item to play', '0.5')
  await click('Store the first item on the phone')
  await until(() => document.body.textContent.includes('Stored on the phone'))
  await click('Start: an hour locked')
  await until(() => document.hidden)
  await until(() => !document.hidden)
  await click('3x')
  await click('Start: stored file')
  await wait(15000)
  await click('0.5x')
  await wait(15000)
  await click('Start: play and lock at once')
})()
