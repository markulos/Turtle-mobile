import { Animated } from 'react-native';
import { rideNode } from '../railRide';

const at = (offset, max) => rideNode(new Animated.Value(offset), new Animated.Value(max), 20, 600).__getValue();

describe('where the rail’s mark rides', () => {
  test('head, middle and foot of the list', () => {
    expect(at(0, 9000)).toBe(20);
    expect(at(4500, 9000)).toBe(320);
    expect(at(9000, 9000)).toBe(620);
  });

  test('a rubber-band at either end leaves it at the end', () => {
    expect(at(-80, 9000)).toBe(20);
    expect(at(9100, 9000)).toBe(620);
  });

  test('a list that grows while it is measured moves the mark by itself', () => {
    const max = new Animated.Value(1000);
    const y = rideNode(new Animated.Value(500), max, 0, 100);
    expect(y.__getValue()).toBe(50);
    max.setValue(2000);
    expect(y.__getValue()).toBe(25);
  });
});
