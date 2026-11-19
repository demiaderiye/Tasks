import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and events are async.
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import {
  DEFAULT_APPEARANCE,
  withEquipment,
  type CharacterAppearance,
  type ItemLook,
} from '../appearance';
import { EQUIPMENT_PIECES } from '../assets/generatedAssetRegistry';
import { CharacterCustomizer } from './CharacterCustomizer';
import { CharacterRenderer } from './CharacterRenderer';

describe('CharacterRenderer', () => {
  it('stacks one image per chosen layer, in layer order', async () => {
    await render(<CharacterRenderer appearance={DEFAULT_APPEARANCE} size={350} />);

    const layers = screen.getAllByTestId(/^character-layer-/).map((node) => node.props.testID);
    expect(layers).toEqual([
      'character-layer-body',
      'character-layer-pupils',
      'character-layer-eyelashes',
      'character-layer-eyebrows',
      'character-layer-mouth',
      'character-layer-shoes',
      'character-layer-bottom',
      'character-layer-top',
      'character-layer-hair',
    ]);
  });

  it('draws multipart equipment, capes behind the body and both cuts of fitted art', async () => {
    const look = withEquipment({ ...DEFAULT_APPEARANCE, body: 'female_buff' }, [
      { back: 'elven_guard.cape', mantle: 'elven_guard.cape_mantle' },
      { gloves: 'high_knight.gauntlets', bracers: 'high_knight.vambraces' },
      { top: 'monk.wrap_top' },
    ]);

    await render(<CharacterRenderer appearance={look} size={350} />);

    const layers = screen.getAllByTestId(/^character-layer-/);
    expect(layers[0]?.props.testID).toBe('character-layer-back');
    expect(screen.getAllByTestId('character-layer-gloves')).toHaveLength(2); // left + right
    expect(screen.getByTestId('character-layer-top').props.source).toBe(
      EQUIPMENT_PIECES['monk.wrap_top']?.images.female[0],
    );
  });

  it('skips art this release does not have instead of crashing', async () => {
    const stale = { ...DEFAULT_APPEARANCE, top: 'retired_set.top', back: 'gone.cape' };

    await render(<CharacterRenderer appearance={stale} size={350} />);

    expect(screen.queryByTestId('character-layer-top')).toBeNull();
    expect(screen.queryByTestId('character-layer-back')).toBeNull();
    expect(screen.getByTestId('character-layer-body')).toBeTruthy();
  });

  it('scales the whole canvas together, keeping the art aspect ratio', async () => {
    await render(<CharacterRenderer appearance={DEFAULT_APPEARANCE} size={350} />);

    expect(StyleSheet.flatten(screen.getByTestId('character-canvas').props.style)).toMatchObject({
      left: -0,
      top: -0,
      width: 222, // 444 * 350 / 700
      height: 350,
    });
  });

  it('frames a region by offsetting the canvas, not by moving layers', async () => {
    await render(<CharacterRenderer appearance={DEFAULT_APPEARANCE} size={95} region="face" />);

    // face region: x 140, y 205, 190 px high -> scale 0.5
    expect(StyleSheet.flatten(screen.getByTestId('character-canvas').props.style)).toMatchObject({
      left: -70,
      top: -102.5,
      width: 222,
      height: 350,
    });
  });
});

function Harness({
  onChange,
  itemLooks,
}: {
  onChange: (appearance: CharacterAppearance) => void;
  itemLooks?: ItemLook[];
}) {
  const [value, setValue] = useState<CharacterAppearance>(DEFAULT_APPEARANCE);
  return (
    <CharacterCustomizer
      value={value}
      itemLooks={itemLooks}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

const previewLayers = () =>
  within(screen.getByTestId('character-preview'))
    .getAllByTestId(/^character-layer-/)
    .map((node) => String(node.props.testID).replace('character-layer-', ''));

describe('CharacterCustomizer', () => {
  it('updates the preview as soon as an option is chosen', async () => {
    const onChange = jest.fn();
    await render(<Harness onChange={onChange} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Facial hair' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Facial hair 2' }));

    expect(previewLayers()).toContain('beard');
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_APPEARANCE, beard: '2' });
  });

  it('removes an optional layer with its "No …" option', async () => {
    await render(<Harness onChange={jest.fn()} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Hair' }));
    await fireEvent.press(screen.getByRole('button', { name: 'No hair' }));

    expect(previewLayers()).not.toContain('hair');
  });

  it('shows the outfit over face and hair edits but not over base clothes', async () => {
    const onChange = jest.fn();
    await render(<Harness onChange={onChange} itemLooks={[{ back: 'mage.cape' }]} />);

    expect(previewLayers()).toContain('back');

    await fireEvent.press(screen.getByRole('button', { name: 'Top' }));

    expect(previewLayers()).not.toContain('back');
    expect(screen.getByText(/equipped items are worn over these clothes/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled(); // equipment never enters the saved look
  });

  it('never offers to remove a required layer', async () => {
    await render(<Harness onChange={jest.fn()} />);

    expect(screen.getByRole('button', { name: 'Skin tone 1' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'No skin tone' })).toBeNull();
  });

  it('offers the shared hair color on hair tabs', async () => {
    const onChange = jest.fn();
    await render(<Harness onChange={onChange} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Bangs' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Blonde' }));

    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_APPEARANCE, hair_color: 'blonde' });
  });

  it('swaps the top and bottom for a gown so the look stays valid', async () => {
    const onChange = jest.fn();
    await render(<Harness onChange={onChange} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Dress' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Dress 5' }));

    expect(onChange).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      dress: '5',
      top: null,
      bottom: null,
    });
    expect(previewLayers()).toEqual(expect.arrayContaining(['dress']));
    expect(previewLayers()).not.toContain('top');
  });
});
