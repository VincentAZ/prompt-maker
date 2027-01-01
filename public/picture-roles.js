// Saved workflows and prompt sets carry their picture labels, including older copies of the starter.
export function usesPlaceAndPerson(model, slots) {
  return Boolean(model?.characterSheet && slots?.[0]?.label === 'Place' && slots[1]?.label === 'Person');
}

// Everybody you keep who is in a picture: [{ id, name, photo, key, likeness }]. Who its card was made with, and the second
// one, unless this one was rendered without their photo. key: where your answer to "Is it them?" is kept on it.
export const peopleIn = it => [['person', 'likeness'], ['second', 'likeness2']].flatMap(([who, key]) => (it.entry?.[who] && it.render?.[who] !== false ? [{ ...it.entry[who], key, likeness: it.render?.[key] || '' }] : []));

// The pictures on the form, given to another workflow by what they show and not by where they stand: a person goes to
// the slot that asks for a person. pics = [{ label, … } | null] as on the form; slots = the workflow's ([] = one picture).
// Returns one per slot (null = nothing for it).
export function picturesFor(model, slots, pics) {
  const want = slots?.length ? slots : [{}];
  const free = pics.map((p, i) => (p ? i : -1)).filter(i => i >= 0);
  const take = i => { free.splice(free.indexOf(i), 1); return pics[i]; };
  const out = want.map(slot => {
    const i = slot.label ? free.find(k => pics[k].label === slot.label) : undefined;
    return i === undefined ? undefined : take(i);
  });
  return out.map((p, i) => {
    if (p !== undefined) return p;
    // No picture says it is this one. A model that keeps a person wants the person first; else they go in order.
    const person = i === 0 && !want[0].label && model?.characterSheet ? free.find(k => pics[k].label === 'Person') : undefined;
    if (person !== undefined) return take(person);
    return free.includes(i) ? take(i) : null;
  });
}
