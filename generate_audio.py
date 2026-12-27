import re, os, asyncio, random
import edge_tts
from edge_tts.exceptions import NoAudioReceived

with open('index.html', encoding='utf-8') as f:
    html = f.read()

words = set()
for m in re.finditer(r"const WORDS_\w+ = \[(.*?)\];", html, re.DOTALL):
    for item in re.finditer(r"\[([^\]]*)\]", m.group(1)):
        parts = re.findall(r"'([^']*)'", item.group(1))
        if parts:
            w = ''.join(parts).lower().replace('\\u0301', '')
            if w:
                words.add(w)

print(f'Найдено слов: {len(words)}')
os.makedirs('audio', exist_ok=True)

# Можно чередовать голоса — если один перегружен, другой может работать
VOICES = ['ru-RU-SvetlanaNeural']
RATE = '-10%'

async def generate_word(word):
    path = f'audio/{word}.mp3'
    if os.path.exists(path):
        return True

    for attempt in range(1, 6):  # до 5 попыток на слово
        voice = VOICES[(attempt - 1) % len(VOICES)]
        try:
            c = edge_tts.Communicate(word, voice, rate=RATE, max_retries=2)
            await c.save(path)
            await asyncio.sleep(1.0)  # пауза после успеха
            return True
        except (NoAudioReceived, Exception) as e:
            wait = 3 * attempt + random.uniform(0, 2)
            print(f'  попытка {attempt} не удалась ({type(e).__name__}), ждём {wait:.1f} с...')
            await asyncio.sleep(wait)

    print(f'  ❌ не удалось сгенерировать: {word}')
    return False

async def main():
    ok, fail = 0, 0
    for i, w in enumerate(sorted(words), 1):
        print(f'[{i}/{len(words)}] {w}')
        if await generate_word(w):
            ok += 1
        else:
            fail += 1
    print(f'\nГотово. Успешно: {ok}, не удалось: {fail}')

asyncio.run(main())