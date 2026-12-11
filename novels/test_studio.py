import json
from django.contrib.auth import get_user_model
from django.test import Client, SimpleTestCase, TestCase
from .studio import validate_scene

VALID = 'label start:\n    scene cozy_room\n    show cat\n    cat "Начнём нашу историю?"\n    return'


class StudioTests(SimpleTestCase):
    def test_mockup_example(self):
        result = validate_scene(VALID)
        self.assertTrue(result['ok'])
        self.assertTrue(result['chapter_complete'])
        self.assertEqual(result['frames'][0]['speaker'], 'Кот')

    def test_preview_of_example_does_not_complete_exercise(self):
        client = Client(HTTP_HOST='127.0.0.1')
        for text in ['Начнем нашу историю!!!', 'Замените на свою реплику', 'фраза', 'Кот ищет потерянный ключ.']:
            with self.subTest(text=text):
                source = 'define cat = Character("Барсик")\n' + VALID.replace('Начнём нашу историю?', text)
                result = client.post('/studio/check/', {'source': source, 'chapter': 1},
                                     content_type='application/json').json()
                self.assertTrue(result['ok'])
                self.assertEqual(result['chapter_complete'], text.startswith('Кот ищет'))

        source = 'define cat = Character("Имя")\n' + VALID.replace('Начнём нашу историю?', 'Ключ на столе.')
        result = client.post('/studio/check/', {'source': source, 'chapter': 1}, content_type='application/json').json()
        self.assertFalse(result['lesson_requirements']['1.1']['name'])
        self.assertFalse(result['lessons']['1.1'])

    def test_both_choices_require_distinct_replies(self):
        client = Client(HTTP_HOST='127.0.0.1')
        menu = (
            '    menu:\n'
            '        "Открыть дверь":\n'
            '            $ stayed = True\n'
            '            "Кот нашёл ключ."\n'
            '        "Заглянуть в окно":\n'
            '            $ stayed = False\n'
            '            "Кот нашёл ключ!"\n'
        )
        source = VALID.replace('    return', menu + '    return')
        result = client.post('/studio/check/', {'source': source, 'chapter': 2},
                             content_type='application/json').json()
        self.assertTrue(result['ok'])
        self.assertFalse(result['lessons']['2.1'])
        self.assertFalse(result['chapter_complete'])

    def test_menu_can_open_before_the_first_reply(self):
        client = Client(HTTP_HOST='127.0.0.1')
        source = (
            'define cat = Character("Марсик")\n'
            'label start:\n    scene cozy_room\n    show cat\n'
            '    menu:\n'
            '        "Погладить":\n            cat "Мур."\n'
            '        "Отойти":\n            cat "Ну и ладно."\n'
            '    return'
        )

        def check(code):
            return client.post('/studio/check/', {'source': code, 'chapter': 2},
                               content_type='application/json').json()

        result = check(source)
        self.assertTrue(result['lessons']['2.1'])
        self.assertEqual(result['frames'], [
            {'background': 'cozy_room', 'character': 'cat', 'speaker': '', 'text': '', 'menu_prompt': True}
        ])
        self.assertEqual([choice['frames'][0]['text'] for choice in result['choices']], ['Мур.', 'Ну и ладно.'])
        result = check(source.replace('cat "Ну и ладно."', 'return'))
        self.assertFalse(result['ok'])
        self.assertEqual([(error['line'], error['title']) for error in result['errors']],
                         [(8, 'Нет реплики в варианте')])

    def test_room_lesson_requires_background_and_character_in_the_reply(self):
        client = Client(HTTP_HOST='127.0.0.1')
        room = 'define cat = Character("Барсик")\n' + VALID
        no_cat = room.replace('    show cat\n', '')
        no_setting = no_cat.replace('    scene cozy_room\n', '')
        for source, expected in ((no_setting, False), (no_cat, False), (room, True)):
            with self.subTest(source=source):
                result = client.post('/studio/check/', {
                    'source': source, 'chapter': 1,
                }, content_type='application/json').json()
                self.assertTrue(result['ok'])
                self.assertEqual(result['lessons']['1.2'], expected)

    def test_missing_return_retains_partial_requirements_without_enabling_preview(self):
        client = Client(HTTP_HOST='127.0.0.1')
        source = 'define cat = Character("Барсик")\nlabel start:\n    cat "Ключ на столе."'
        result = client.post('/studio/check/', {'source': source, 'chapter': 1},
                             content_type='application/json').json()
        self.assertFalse(result['ok'])
        self.assertEqual(result['frames'], [])
        self.assertEqual(result['lesson_requirements']['1.1'], {'name': True, 'line': True, 'return': False})

    def test_dialogue_lesson_requires_distinct_cat_replies_in_the_room(self):
        client = Client(HTTP_HOST='127.0.0.1')
        for second_line, removed, expected in (
            ('cat "Начнём нашу историю?"', '', False),
            ('cat "Начнем нашу историю!"', '', False),
            ('"Я слышу шаги."', '', False),
            ('cat "Я слышу шаги."', '    scene cozy_room\n    show cat\n', False),
            ('cat "Я слышу шаги."', '    show cat\n', False),
            ('scene street\n    cat "Я слышу шаги."', '', False),
            ('cat "Я слышу шаги."', '', True),
        ):
            with self.subTest(second_line=second_line, removed=removed):
                source = 'define cat = Character("Барсик")\n' + VALID.replace(removed, '').replace(
                    '    return', f'    {second_line}\n    return',
                )
                result = client.post('/studio/check/', {
                    'source': source, 'chapter': 1,
                }, content_type='application/json').json()
                self.assertTrue(result['ok'])
                self.assertEqual(result['lessons']['1.3'], expected)

    def test_course_and_topic_links(self):
        client = Client(HTTP_HOST='127.0.0.1')
        for chapter in range(1, 5):
            self.assertContains(client.get('/studio/', {'chapter': chapter}), 'data-open-chapters="4"')
        self.assertRedirects(client.get('/studio/', {'chapter': 5}), '/studio/')
        index = client.get('/studio/commands/')
        self.assertContains(index, 'Пройти новеллу')
        self.assertContains(index, 'Галерея')
        for number in range(1, 17):
            self.assertContains(client.get(f'/studio/commands/{number}/'), 'Вернуться в студию')
        self.assertContains(client.get('/studio/commands/1/'), 'Полный Ren’Py')
        self.assertContains(client.get('/studio/commands/6/'), 'jump stay')
        self.assertContains(client.get('/studio/commands/6/'), 'label leave:')
        self.assertContains(client.get('/studio/commands/4/'), 'lesson=1.2')
        self.assertContains(client.get('/studio/commands/12/'), 'chapter=4')
        self.assertContains(client.get('/studio/commands/', {'q': 'Не указан персонаж'}), 'Фон и персонаж')

    def test_untitled_chapter_sequence(self):
        client = Client(HTTP_HOST='127.0.0.1')

        def check(source, chapter):
            return client.post('/studio/check/', {'source': source, 'chapter': chapter},
                               content_type='application/json').json()

        intro = 'define cat = Character("Барсик")\nlabel start:\n    cat "Вижу свет в окне."\n'
        self.assertTrue(check(intro + '    return', 1)['chapter_complete'])
        menu = ('    menu:\n'
                '        "Войти в дом":\n            cat "Здесь горит печь."\n'
                '        "Идти дальше":\n            cat "Покажу дорогу."\n')
        self.assertTrue(check(intro + menu + '    return', 2)['chapter_complete'])

        assigned = menu.replace('            cat "Здесь', '            $ ate = True\n            cat "Здесь')
        condition = '    if ate:\n        cat "Есть тёплый хлеб."\n    else:\n        cat "Скоро рассвет."\n'
        source = intro + '    $ ate = False\n' + assigned + condition + '    return'
        self.assertTrue(check(source, 3)['lessons']['3.1'])
        self.assertFalse(check(source, 3)['lessons']['3.2'])
        self.assertFalse(check(source, 4)['chapter_complete'])

        value = '    $ name = "Маша"\n    cat "Привет, [name]."\n'
        source = source.replace('    $ ate', value + '    $ ate', 1)
        result = check(source, 3)
        self.assertTrue(result['lessons']['3.2'])
        self.assertEqual(result['frames'][-1]['text'], 'Привет, Маша.')

        endings = ('    if ate:\n        jump stay\n    else:\n        jump leave\n'
                   'label stay:\n    scene room\n    cat "Останься."\n    return\n'
                   'label leave:\n    scene room\n    cat "Иди."\n    return')
        final = source.replace(condition + '    return', endings)
        self.assertTrue(check(final, 3)['lessons']['3.3'])
        result = check(final, 4)
        self.assertTrue(result['lessons']['4.1'])
        self.assertEqual([choice['frames'][-1]['text'] for choice in result['choices']], ['Останься.', 'Иди.'])
        self.assertFalse(check(final.replace('Иди.', 'Останься.'), 4)['lessons']['4.1'])
        for target in ('missing', 'start'):
            result = check(final.replace('jump leave', 'jump ' + target), 4)
            self.assertFalse(result['ok'])
            self.assertEqual(result['frames'], [])
            self.assertEqual(result['errors'][0]['line'],
                             final.splitlines().index('        jump leave') + 1)

    def test_unknown_commands_are_errors(self):
        for command in ['python:','import os','sayy "Привет"','scene unknown','show unknown']:
            result = validate_scene('label start:\n    '+command+'\n    return')
            self.assertFalse(result['ok'], command)
            self.assertEqual(result['errors'][0]['line'], 2)
            self.assertEqual(result['frames'], [])

    def test_structure_and_order(self):
        for source in ['', 'scene cozy_room', VALID.replace('    show cat\n',''),
                       VALID.replace('    return',''), VALID+'\n    cat "Поздно"',
                       VALID.replace('    scene','  scene'), VALID.replace('    scene','    \tscene'), VALID.replace('cozy_room','street')]:
            self.assertFalse(validate_scene(source)['ok'], source)

    def test_independent_errors_and_recheck(self):
        source = 'label start:\n    scene unknown\n    show cat\n    cat "Ok"\n    sayy "Oops"\n    return'
        result = validate_scene(source)
        self.assertEqual([error['line'] for error in result['errors']], [2, 5])
        self.assertFalse(result['chapter_complete'])
        self.assertEqual(result['frames'], [])
        fixed = validate_scene(source.replace('scene unknown', 'scene cozy_room'))
        self.assertEqual([error['line'] for error in fixed['errors']], [5])

    def test_structural_error_reports_incomplete_check(self):
        result = validate_scene('label start:\n    scene unknown\n    menu\n        "Option":')
        self.assertEqual([error['line'] for error in result['errors']], [2, 3])
        self.assertTrue(result['incomplete'])

    def test_independent_dialogue_errors_in_menu_branches(self):
        menu = ('    menu:\n'
                '        "Door":\n'
                '            "Missing quote\n'
                '        "Window":\n'
                '            ""\n')
        source = VALID.replace('    return', menu + '    return')
        result = Client(HTTP_HOST='127.0.0.1').post('/studio/check/', {'source': source, 'chapter': 2},
                                                    content_type='application/json').json()
        self.assertEqual([error['line'] for error in result['errors']], [7, 9])
        self.assertFalse(result.get('incomplete', False))
        self.assertFalse(result['chapter_complete'])

    def test_literal_html_and_multiple_lines(self):
        source = VALID.replace('cat "Начнём нашу историю?"', 'cat "<img src=x onerror=alert(1)>"\n    cat "Вторая реплика"')
        result = validate_scene(source)
        self.assertTrue(result['ok'])
        self.assertEqual(len(result['frames']), 2)
        self.assertEqual(result['frames'][0]['text'], '<img src=x onerror=alert(1)>')

    def test_audio_is_accepted_and_warns_in_scene_and_branches(self):
        client = Client(HTTP_HOST='127.0.0.1')
        commands = '    play music "audio/room.ogg"\n    play sound "audio/knock.wav"\n'
        menu = ('    menu:\n'
                '        "Остаться":\n            play sound "audio/bell.ogg"\n            cat "Останусь."\n'
                '        "Уйти":\n            cat "Уйду."\n')
        for chapter, source in ((1, VALID.replace('    return', commands + '    return')),
                                (2, VALID.replace('    return', menu + '    return'))):
            with self.subTest(chapter=chapter):
                result = client.post('/studio/check/', {'source': source, 'chapter': chapter},
                                     content_type='application/json').json()
                self.assertTrue(result['ok'])
                self.assertTrue(result['silent_audio'])
                self.assertNotIn('sound', result['frames'][0])
        comment = VALID.replace('    return', '    # play music "audio/room.ogg"\n    return')
        self.assertFalse(client.post('/studio/check/', {'source': comment},
                                     content_type='application/json').json()['silent_audio'])

    def test_api_and_csrf(self):
        client = Client(enforce_csrf_checks=True, HTTP_HOST='127.0.0.1')
        self.assertEqual(client.get('/studio/').status_code, 200)
        self.assertEqual(client.get('/studio/check/').status_code, 405)
        data = json.dumps({'source': VALID})
        self.assertEqual(client.post('/studio/check/',data,content_type='application/json').status_code,403)
        token = client.cookies['csrftoken'].value
        response = client.post('/studio/check/',data,content_type='application/json',HTTP_X_CSRFTOKEN=token)
        self.assertTrue(response.json()['ok'])
        for data in ['{broken', '[]', '{"source": 1}', json.dumps({'source':'x'*20001})]:
            self.assertEqual(client.post('/studio/check/',data,content_type='application/json',HTTP_X_CSRFTOKEN=token).status_code,400)


class StudioAccountTests(TestCase):
    def test_account_rejects_stale_saves_and_keeps_latest_draft(self):
        user = get_user_model().objects.create_user(username='studio-test')
        first, second = [Client(HTTP_HOST='127.0.0.1') for _ in range(2)]
        first.force_login(user)
        second.force_login(user)

        def save(client, version, source):
            return client.post('/studio/save/', {
                'version': version,
                'drafts': {'1.1': {'source': source, 'starter': '', 'complete': False}},
            }, content_type='application/json')

        saved = save(first, 0, 'first version')
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()['version'], 1)
        latest = save(second, 1, 'server version')
        self.assertEqual(latest.json()['version'], 2)
        stale = save(first, 1, 'unsynced browser edits')
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.json()['drafts']['1.1']['source'], 'server version')
        first.logout()
        first.force_login(user)
        self.assertEqual(first.get('/studio/').context['account_snapshot']['drafts']['1.1']['source'],
                         'server version')

    def test_legacy_account_starts_at_version_zero(self):
        from .models import UserNovel
        from .studio import PROJECT_TITLE

        user = get_user_model().objects.create_user(username='legacy-studio')
        drafts = {'1.1': {'source': VALID, 'starter': '', 'complete': True}}
        UserNovel.objects.create(owner=user, title=PROJECT_TITLE, scenes={'studio_drafts': drafts})
        self.client.force_login(user)
        response = self.client.get('/studio/', HTTP_HOST='127.0.0.1')
        self.assertEqual(response.context['account_snapshot'], {'version': 0, 'drafts': drafts})
