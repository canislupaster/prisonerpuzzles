export const COUNTDOWN_CHEAT = `visits = 0
def enter() -> bool:
  global visits
  visits += 1
  return visits >= 100`;

export const BASIC = `visited = False
count = 1
def enter() -> bool:
  global visited, count, state
  if id == 0 and state:
    count += 1
    state = False
  elif id != 0 and not visited and not state:
    visited = True
    state = True
  return count >= n`;

export const UNKNOWN_START = BASIC.replace("visited = False", "visited = 2")
	.replace("count = 1", "count = 2").replace(
		"not visited and not state",
		"visited > 0 and not state",
	).replace("visited = True", "visited -= 1").replace(
		"count >= n",
		"count >= 2*n",
	);

export const UNIFORM = `visited = False
count = 1
leader = False
def enter() -> bool:
  global visited, count, leader, state
  if state and (not visited or leader):
    leader = True
    state = False
    count += 1
  elif not visited:
    state = True
  visited = True
  return count >= n`;

export const TRISTATE = `visited = False
count = 1
leader = False
def enter() -> bool:
  global visited, count, leader, state
  if state == 0:
    leader = True
    state = 1
  elif not visited and state == 1 and not leader:
    visited = True
    state = 2
  elif state == 2 and leader:
    count += 1
    state = 1
  return count >= n`;

export const RANDOM = `import random
cur = 1
def enter() -> bool:
  global cur, state
  accept = random.random() < pow(cur / ((n+1)/2), 1.3 if n>10 else 1.8)
  if accept and state:
    cur += 1
    state = False
  if cur >= n:
    return True
  if not accept and not state and cur > 0:
    cur -= 1
    state = True
  return False`;

export const ADVERSARY = `def rotations(count):
  prisoners = [prisoner] * count
  visits = []
  state = False
  while True:
    for i in range(count):
      seen = []
      while (prisoners[i], state) not in seen:
        seen.append((prisoners[i], state))
        visits.append(i)
        result = prisoners[i].next(state)
        if result is None:
          yield visits
          return
        prisoners[i], state = result
      yield None

def solve() -> list[int]:
  attempts = [rotations(2), rotations(3)]
  while True:
    for attempt in attempts:
      result = next(attempt)
      if result is not None:
        return result`;
