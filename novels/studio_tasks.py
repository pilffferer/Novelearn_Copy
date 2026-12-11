"""Check the practical task separately from the preview's syntax."""
import unicodedata


SAMPLE_LINES = ('Начнём нашу историю?', 'Куда пойдём?', 'Я слышу шаги.', 'фраза')


def normalized(text):
    text = unicodedata.normalize('NFKC', text.casefold()).replace('ё', 'е')
    return ''.join(c for c in text if c.isalnum())


def own_text(text, samples=()):
    value = normalized(text)
    return bool(value) and not value.startswith('замени') and all(
        value != normalized(sample) for sample in samples
    )


def scene_requirements(frames, character_name, finished):
    replies = [frame for frame in frames if frame['speaker']]
    room = any(frame['background'] == 'cozy_room' for frame in replies)
    room_replies = [frame for frame in replies if frame['background'] == 'cozy_room' and frame['character'] == 'cat']
    lines = {normalized(frame['text']) or frame['text'].strip() for frame in room_replies}
    return {
        '1.1': {
            'name': bool(character_name and own_text(character_name, ('Имя',))),
            'line': bool(replies) and all(own_text(frame['text'], SAMPLE_LINES) for frame in replies),
            'return': finished,
        },
        '1.2': {
            'room': room,
            'cat': bool(room_replies),
        },
        '1.3': {
            'room': room,
            'cat': bool(room_replies),
            'second_line': len(lines) >= 2,
        },
    }


def check_lessons(chapter, result):
    if chapter == 1:
        return {lesson: all(requirements.values()) for lesson, requirements in result['lesson_requirements'].items()}

    choices = result.get('choices', ())
    if len(choices) != 2:
        return {}
    first, second = choices
    different_options = normalized(first['text']) != normalized(second['text'])
    left, right = result['path_frames']
    left_conditions, right_conditions = result['path_conditions']

    def scene_key(frame):
        return frame['background'], normalized(frame['text'])

    condition = any(
        flag != other_flag and [scene_key(frame) for frame in left[index:]] !=
        [scene_key(frame) for frame in right[other_index:]]
        for number, (flag, index) in left_conditions.items()
        if number in right_conditions
        for other_flag, other_index in (right_conditions[number],)
    )
    distinct_endings = (
        len(set(result['path_labels'])) == 2
        and all(label != 'start' for label in result['path_labels'])
        and scene_key(left[-1]) != scene_key(right[-1])
    )
    return {
        '2.1': different_options and normalized(first['frames'][0]['text']) != normalized(second['frames'][0]['text']),
        '3.1': different_options and condition,
        '3.2': different_options and condition and result['used_value'],
        '3.3': different_options and condition and distinct_endings,
        '4.1': different_options and condition and distinct_endings,
    }
