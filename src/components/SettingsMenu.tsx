// Portions of this file are Copyright 2021 Google LLC, and licensed under GPL2+. See COPYING.

import { CSSProperties, useContext, useRef, useState } from 'react';
import { Button } from 'primereact/button';
import { MenuItem } from 'primereact/menuitem';
import { Menu } from 'primereact/menu';
import { Dialog } from 'primereact/dialog';
import { ModelContext } from './contexts.ts';
import { isInStandaloneMode } from '../utils.ts';
import { confirmDialog } from 'primereact/confirmdialog';

const BACKGROUND_COLORS = [
 {name: 'Mellangrå', value: '#606060'},
 {name: 'Ljusgrå', value: '#B0B0B0'},
 {name: 'CAD-blå', value: '#34495E'},
 {name: 'Grafit', value: '#303030'},
 {name: 'Vit', value: '#FFFFFF'},
 {name: 'OpenSCAD-gul', value: '#F5E6A8'},
];

const DEFAULT_BACKGROUND = '#606060';
const BACKGROUND_STORAGE_KEY = 'openscad-playground-viewer-background';
const BACKGROUND_EVENT = 'openscad-playground-background-change';

const DIMENSIONS_STORAGE_KEY = 'openscad-playground-show-dimensions';
const DIMENSIONS_EVENT = 'openscad-playground-dimensions-change';

const MEASURE_EVENT = 'openscad-playground-measure-change';
const MEASURE_RESET_EVENT = 'openscad-playground-measure-reset';

function getSavedBackground(): string {
 try {
  const saved = localStorage.getItem(BACKGROUND_STORAGE_KEY);
  if (saved && BACKGROUND_COLORS.some(color => color.value === saved)) {
   return saved;
  }
 } catch (error) {
  console.warn('Could not read background preference:', error);
 }
 return DEFAULT_BACKGROUND;
}

function getSavedDimensions(): boolean {
 try {
  return localStorage.getItem(DIMENSIONS_STORAGE_KEY) === 'true';
 } catch (error) {
  console.warn('Could not read dimensions preference:', error);
 }
 return false;
}

export default function SettingsMenu({
 className,
 style
}: {
 className?: string,
 style?: CSSProperties
}) {
 const model = useContext(ModelContext);
 if (!model) throw new Error('No model');

 const state = model.state;
 const settingsMenu = useRef<Menu>(null);

 const [backgroundDialogVisible, setBackgroundDialogVisible] = useState(false);
 const [backgroundColor, setBackgroundColor] = useState(getSavedBackground);
 const [showDimensions, setShowDimensions] = useState(getSavedDimensions);
 const [measureEnabled, setMeasureEnabled] = useState(false);

 const changeBackgroundColor = (color: string) => {
  if (!BACKGROUND_COLORS.some(item => item.value === color)) return;

  setBackgroundColor(color);

  try {
   localStorage.setItem(BACKGROUND_STORAGE_KEY, color);
  } catch (error) {
   console.warn('Could not save background preference:', error);
  }

  window.dispatchEvent(
   new CustomEvent(BACKGROUND_EVENT, {detail: {color}})
  );
 };

 const changeDimensionsVisibility = () => {
  const newValue = !showDimensions;
  setShowDimensions(newValue);

  try {
   localStorage.setItem(DIMENSIONS_STORAGE_KEY, String(newValue));
  } catch (error) {
   console.warn('Could not save dimensions preference:', error);
  }

  window.dispatchEvent(
   new CustomEvent(DIMENSIONS_EVENT, {
    detail: {visible: newValue}
   })
  );
 };

 const changeMeasureVisibility = () => {
  const newValue = !measureEnabled;
  setMeasureEnabled(newValue);

  window.dispatchEvent(
   new CustomEvent(MEASURE_EVENT, {
    detail: {enabled: newValue}
   })
  );
 };

 const resetMeasurement = () => {
  window.dispatchEvent(new Event(MEASURE_RESET_EVENT));
 };

 return (
  <>
   <Menu
    model={[
     {
      label: state.view.layout.mode === 'multi'
       ? 'Switch to single panel mode'
       : 'Switch to side-by-side mode',
      icon: 'pi pi-table',
      command: () => model.changeLayout(
       state.view.layout.mode === 'multi' ? 'single' : 'multi'
      ),
     },
     {
      separator: true
     },
     {
      label: state.view.showAxes ? 'Hide axes' : 'Show axes',
      icon: 'pi pi-asterisk',
      command: () => model.mutate(
       s => s.view.showAxes = !s.view.showAxes
      )
     },
     {
      label: state.view.lineNumbers ? 'Hide line numbers' : 'Show line numbers',
      icon: 'pi pi-list',
      command: () => model.mutate(
       s => s.view.lineNumbers = !s.view.lineNumbers
      )
     },
     {
      separator: true
     },
     {
      label: 'Bakgrundsfärg',
      icon: 'pi pi-palette',
      command: () => {
       setBackgroundColor(getSavedBackground());
       setBackgroundDialogVisible(true);
      }
     },
     {
      label: showDimensions ? 'Dölj modellmått' : 'Visa modellmått',
      icon: 'pi pi-arrows-alt',
      command: changeDimensionsVisibility
     },
     {
      separator: true
     },
     {
      label: measureEnabled ? 'Stäng av mätverktyg' : 'Aktivera mätverktyg',
      icon: 'pi pi-pencil',
      command: changeMeasureVisibility
     },
     {
      label: 'Nollställ mätning',
      icon: 'pi pi-refresh',
      disabled: !measureEnabled,
      command: resetMeasurement
     },
     ...(isInStandaloneMode() ? [
      {
       separator: true
      },
      {
       label: 'Clear local storage',
       icon: 'pi pi-list',
       command: () => {
        confirmDialog({
         message:
          "This will clear all the edits you've made and files you've created in this playground " +
          "and will reset it to factory defaults. " +
          "Are you sure you wish to proceed? (you might lose your models!)",
         header: 'Clear local storage',
         icon: 'pi pi-exclamation-triangle',
         accept: () => {
          localStorage.clear();
          location.reload();
         },
         acceptLabel: 'Clear all files!',
         rejectLabel: 'Cancel'
        });
       },
      },
     ] : []),
    ] as MenuItem[]}
    popup
    ref={settingsMenu}
   />

   <Button
    title="Settings menu"
    style={style}
    className={className}
    rounded
    text
    icon="pi pi-cog"
    onClick={(e) => settingsMenu.current?.toggle(e)}
   />

   <Dialog
    header="Bakgrundsfärg"
    visible={backgroundDialogVisible}
    onHide={() => setBackgroundDialogVisible(false)}
    modal
    dismissableMask
    draggable={false}
    resizable={false}
    style={{width: 'min(350px, 90vw)'}}
   >
    <div
     style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '14px'
     }}
    >
     <label htmlFor="settings-background-color">
      Välj bakgrundsfärg för 3D-vyn
     </label>

     <select
      id="settings-background-color"
      value={backgroundColor}
      onChange={e => changeBackgroundColor(e.target.value)}
      style={{
       width: '100%',
       padding: '10px',
       fontSize: '15px',
       borderRadius: '6px',
       border: '1px solid #aaa',
       backgroundColor: '#fff',
       color: '#222',
       cursor: 'pointer'
      }}
     >
      {BACKGROUND_COLORS.map(color => (
       <option key={color.value} value={color.value}>
        {color.name}
       </option>
      ))}
     </select>

     <div
      style={{
       height: '55px',
       borderRadius: '6px',
       border: '1px solid #888',
       backgroundColor
      }}
     />

     <Button
      label="Stäng"
      icon="pi pi-check"
      onClick={() => setBackgroundDialogVisible(false)}
     />
    </div>
   </Dialog>
  </>
 );
}
