"""Parse and preview the studio's supported scenario commands without executing code."""
import json
import re


STRING = r'"(?:[^"\\]|\\.)*"'
AUDIO_COMMAND = re.compile(rf'play (?:music|sound) {STRING}')
IDENTIFIER = r'[A-Za-z_][A-Za-z_0-9]*'
VARIABLE = r'(?:ate|stayed)'
LITERAL = rf'(?:True|False|-?[0-9]{{1,9}}|{STRING})'


def diagnostic(line, hint):
    return {'line': line, 'title': 'Проверьте код главы', 'hint': hint}


class SceneError(Exception):
    def __init__(self, line, hint):
        self.diagnostic = diagnostic(line, hint)


def quote(raw):
    try:
        text = json.loads(raw)
    except ValueError:
        return None
    if isinstance(text, str) and not any(0xD800 <= ord(char) <= 0xDFFF for char in text):
        return text
    return None


class Project:
    def __init__(self, source):
        self.lines = [
            (number, raw.rstrip()) for number, raw in enumerate(source.splitlines(), 1)
            if raw.strip() and not raw.lstrip().startswith('#')
        ]
        self.index = 0
        self.end = len(source.splitlines()) + 1
        self.labels = {}
        self.defaults = {}
        self.jumps = []
        self.errors = []
        self.menu = None
        self.name = 'Кот'
        self.has_character = False

    def current(self):
        return self.lines[self.index] if self.index < len(self.lines) else (self.end, '')

    def advance(self):
        self.index += 1

    def literal(self, raw, line):
        if raw in ('True', 'False'):
            return raw == 'True'
        if raw.startswith('"'):
            text = quote(raw)
            if text is None:
                self.errors.append(diagnostic(line, 'Проверьте текст в двойных кавычках.'))
            return text or ''
        return int(raw)

    def parse(self):
        while self.index < len(self.lines):
            line, raw = self.current()
            self.advance()
            declaration = re.fullmatch(rf'define cat = Character\(({STRING})\)', raw)
            default = re.fullmatch(rf'default ({IDENTIFIER}) = ({LITERAL})', raw)
            label = re.fullmatch(rf'label ({IDENTIFIER}):', raw)
            if declaration and not self.labels:
                name = (quote(declaration[1]) or '').strip()
                if self.has_character or not (1 <= len(name) <= 40) or not name.isprintable():
                    self.errors.append(diagnostic(line, 'Укажите одно имя кота до 40 символов.'))
                else:
                    self.name = name
                    self.has_character = True
            elif default and not self.labels:
                self.defaults[default[1]] = self.literal(default[2], line)
            elif label:
                if label[1] in self.labels:
                    raise SceneError(line, 'Назовите метки по-разному.')
                self.labels[label[1]] = self.block(4, line)
            else:
                raise SceneError(line, 'Объявите персонажа или начните блок с label без отступа.')
        if 'start' not in self.labels:
            raise SceneError(1, 'Добавьте метку label start:.')
        for line, target in self.jumps:
            if target not in self.labels:
                self.errors.append(diagnostic(line, f'Добавьте метку label {target}: или исправьте jump.'))

    def block(self, indent, parent_line):
        nodes = []
        error_count = len(self.errors)
        while self.index < len(self.lines):
            line, raw = self.current()
            command = raw.lstrip()
            width = len(raw) - len(command)
            if width < indent:
                break
            if raw[:width] != ' ' * indent:
                raise SceneError(line, 'Проверьте отступ команды.')
            self.advance()

            assignment = re.fullmatch(rf'\$ ({IDENTIFIER}) = ({LITERAL})', command)
            condition = re.fullmatch(rf'if ({IDENTIFIER}):', command)
            background = re.fullmatch(r'scene (room|cozy_room|street)', command)
            target = re.fullmatch(rf'jump ({IDENTIFIER})', command)
            if command == 'menu:' and indent == 4:
                kind, value = 'menu', self.parse_menu(line)
            elif condition and indent == 4:
                yes = self.block(8, line)
                else_line, otherwise = self.current()
                no = []
                if otherwise == '    else:':
                    self.advance()
                    no = self.block(8, else_line)
                kind, value = 'if', (condition[1], yes, no)
            elif assignment:
                kind, value = 'set', (assignment[1], self.literal(assignment[2], line))
            elif target:
                kind, value = 'jump', target[1]
                self.jumps.append((line, value))
            elif background:
                kind, value = 'scene', 'cozy_room' if background[1] == 'room' else background[1]
            elif command in ('show cat', 'hide cat', 'return'):
                kind, value = command.split()[0], None
            elif AUDIO_COMMAND.fullmatch(command):
                continue
            elif re.match(r'(?:(?:cat|narrator)\s+)?["“]', command):
                match = re.fullmatch(rf'(?:(cat|narrator)\s+)?({STRING})', command)
                phrase = quote(match[2]) if match else None
                if not phrase or not phrase.strip():
                    self.errors.append(diagnostic(line, 'Введите реплику в двойных кавычках.'))
                kind, value = 'say', (match[1] if match else None, phrase or '')
            else:
                self.errors.append(diagnostic(line, 'Проверьте команду и её запись в разборе.'))
                continue
            if nodes and nodes[-1][1] in ('return', 'jump'):
                self.errors.append(diagnostic(line, 'Перенесите команду выше перехода или return.'))
            nodes.append((line, kind, value))

        if not nodes and len(self.errors) == error_count:
            raise SceneError(parent_line, 'Добавьте команду с отступом внутри блока.')
        return nodes

    def parse_menu(self, line):
        if self.menu is not None:
            raise SceneError(line, 'В новелле доступно одно меню с двумя вариантами.')
        self.menu = line
        choices = []
        for _ in range(2):
            option_line, raw = self.current()
            option = re.fullmatch(rf'        ({STRING}):', raw)
            if not option:
                raise SceneError(option_line, 'Напишите два пункта в кавычках с двоеточием.')
            title = quote(option[1])
            if not title or not title.strip():
                self.errors.append(diagnostic(option_line, 'Укажите название пункта.'))
            self.advance()
            branch = self.block(12, option_line)
            if not branch:
                raise SceneError(option_line, 'Добавьте действие внутри пункта.')
            choices.append((option_line, title or '', branch))
        return choices

    def play(self, choice):
        variables = dict(self.defaults)
        frames, conditions = [], {}
        background = character = None
        labels = set()
        label = 'start'
        menu = None

        def run(nodes):
            nonlocal background, character, menu
            for line, kind, value in nodes:
                if kind in ('return', 'jump'):
                    return line, value
                if kind == 'scene':
                    background, character = value, None
                elif kind == 'show':
                    if background != 'cozy_room':
                        raise SceneError(line, 'Перед show cat поставьте фон scene room.')
                    character = 'cat'
                elif kind == 'hide':
                    character = None
                elif kind == 'set':
                    variables[value[0]] = value[1]
                elif kind == 'if':
                    name, yes, no = value
                    if type(variables.get(name)) is not bool:
                        raise SceneError(line, f'Перед условием задайте {name} как True или False.')
                    conditions[line] = (variables[name], len(frames))
                    result = run(yes if variables[name] else no)
                    if result:
                        return result
                elif kind == 'menu':
                    option_line, title, branch = value[choice]
                    stage = {'background': background, 'character': character}
                    menu = (len(frames), option_line, title, stage)
                    result = run(branch)
                    if result:
                        return result
                elif kind == 'say':
                    speaker, text = value
                    substituted_value = False
                    for match in re.finditer(rf'\[({IDENTIFIER})\]', text):
                        name = match[1]
                        if name not in variables:
                            raise SceneError(line, f'Задайте значение {name} перед репликой.')
                        substituted_value |= type(variables[name]) in (int, str)
                    text = re.sub(rf'\[({IDENTIFIER})\]', lambda match: str(variables[match[1]]), text)
                    frames.append({
                        'background': background, 'character': character,
                        'speaker': self.name if speaker == 'cat' else '', 'text': text,
                        'substituted_value': substituted_value,
                    })
            return None

        previous_line = 1
        while label not in labels:
            labels.add(label)
            nodes = self.labels[label]
            result = run(nodes)
            if not result:
                raise SceneError(nodes[-1][0] if nodes else previous_line, 'Завершите путь командой return.')
            previous_line, target = result
            if target is None:
                return frames, menu, label, conditions
            label = target
        raise SceneError(previous_line, 'Переход снова ведёт к уже пройденной метке.')


def validate_project(source):
    project = Project(source)
    base = {'ok': False, 'frames': [], 'chapter_complete': False, 'errors': project.errors}
    try:
        project.parse()
    except SceneError as error:
        project.errors.append(error.diagnostic)
        return {**base, 'incomplete': True}
    if project.errors:
        return base

    paths = []
    for choice in range(2 if project.menu else 1):
        try:
            paths.append(project.play(choice))
        except SceneError as error:
            if error.diagnostic not in project.errors:
                project.errors.append(error.diagnostic)
    if project.errors:
        return base

    frames, menu, *_ = paths[0]
    choices = []
    if project.menu:
        for branch, position, *_ in paths:
            if position is None:
                project.errors.append(diagnostic(project.menu, 'Убедитесь, что сценарий доходит до меню.'))
                return base
            split, option_line, title, _ = position
            if split == len(branch):
                project.errors.append({
                    'line': option_line,
                    'title': 'Нет реплики в варианте',
                    'hint': 'Добавьте реплику под этим пунктом или перейдите к метке с репликой.',
                })
                continue
            choices.append({'text': title, 'frames': branch[split:]})
        if project.errors:
            return base
        split, _, _, stage = menu
        frames = frames[:split] or [dict(stage, speaker='', text='', menu_prompt=True)]
    elif not frames:
        project.errors.append(diagnostic(1, 'Добавьте реплику в сцену.'))
        return base
    return {
        **base, 'ok': True, 'frames': frames, 'choices': choices,
        'language_version': 1, 'character_name': project.name if project.has_character else None,
        'path_labels': [path[2] for path in paths],
        'path_conditions': [path[3] for path in paths],
        'path_frames': [path[0] for path in paths],
        'used_value': any(frame['substituted_value'] for path in paths for frame in path[0]),
    }
