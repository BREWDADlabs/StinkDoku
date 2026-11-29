import { useState } from 'preact/hooks';
import { t, type StringKey } from '../../brand/strings';
import { Button } from '../../brand/ui';
import { LESSONS, withLesson, type Lesson } from '../../core/lessons';
import { useGame } from '../context';
import { LessonView } from '../school/Lesson';
import { TopBack } from '../TopBack';

/** Dragon School: the five lessons, each replayable. */
export function SchoolScreen() {
  const { store } = useGame();
  const [open, setOpen] = useState<Lesson | null>(null);
  const done = store.extras.value.lessons;
  if (open) {
    const finish = (): void => {
      store.updateExtras((e) => ({ ...e, lessons: withLesson(e.lessons, open.id) }));
      setOpen(null);
    };
    return <LessonView lesson={open} index={LESSONS.indexOf(open)} total={LESSONS.length} onDone={finish} onSkip={() => setOpen(null)} />;
  }
  return (
    <main class="screen-school screen-safe" data-screen="school">
      <TopBack />
      <h1>{t('school.title')}</h1>
      <p class="note">{t('school.intro')}</p>
      <ul class="lesson-list">
        {LESSONS.map((lesson) => (
          <li key={lesson.id} class={done.includes(lesson.id) ? 'lesson-row done' : 'lesson-row'}>
            <div>
              <strong>{t(`school.${lesson.id}.name` as StringKey)}</strong>
              <p class="note">{t(`school.${lesson.id}.body` as StringKey)}</p>
            </div>
            <Button variant={done.includes(lesson.id) ? 'secondary' : 'primary'} onClick={() => setOpen(lesson)} aria-label={`${t(`school.${lesson.id}.name` as StringKey)}: ${t(done.includes(lesson.id) ? 'school.replay' : 'school.start')}`}>
              {t(done.includes(lesson.id) ? 'school.replay' : 'school.start')}
            </Button>
          </li>
        ))}
      </ul>
    </main>
  );
}
