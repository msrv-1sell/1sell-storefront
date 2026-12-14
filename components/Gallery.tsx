import { useState, useEffect } from 'react';
import SafeImage from './Image';
import type { GalleryMedia } from '../lib/api';

interface GalleryProps {
  items: GalleryMedia[];
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  showThumbnails?: boolean;
  enableZoom?: boolean;
}

export default function Gallery({
  items,
  alt, 
  className, 
  style,
  showThumbnails = true,
  enableZoom = true
}: GalleryProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isZoomed, setIsZoomed] = useState(false);

  // Поддержка клавиатуры для навигации
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isZoomed) return;
      
      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          setSelectedIndex(prev => prev > 0 ? prev - 1 : items.length - 1);
          break;
        case 'ArrowRight':
          e.preventDefault();
          setSelectedIndex(prev => prev < items.length - 1 ? prev + 1 : 0);
          break;
        case 'Escape':
          e.preventDefault();
          setIsZoomed(false);
          break;
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isZoomed, items.length]);

  if (items.length === 0) {
    return (
      <div className={className} style={style}>
        <SafeImage 
          src={undefined} 
          alt={alt} 
          width={400} 
          height={300}
          style={{ borderRadius: 8, width: '100%', height: 'auto', aspectRatio: '4/3' }}
        />
      </div>
    );
  }

  const activeIndex = Math.min(selectedIndex, items.length - 1);
  const selected = items[activeIndex];
  const videoLabel = `${alt} - видео ${activeIndex + 1}`;
  const videoSelected = selected.kind === 'video';
  const imageAlt = videoSelected ? undefined : selected.alt?.trim() || undefined;

  return (
    <div className={className} style={style}>
      {/* Основное изображение */}
      <div 
        aria-hidden={isZoomed || undefined}
        style={{ 
          position: 'relative', 
          cursor: videoSelected || !enableZoom ? 'auto' : 'pointer',
          borderRadius: 8,
          overflow: 'hidden'
        }}
        onClick={!videoSelected && enableZoom ? () => setIsZoomed(true) : undefined}
      >
        {videoSelected ? (!isZoomed && <video key={selected.url} src={selected.url} aria-label={videoLabel}
          controls playsInline preload="metadata"
          style={{ display: 'block', width: '100%', aspectRatio: '4/3', borderRadius: 8, background: '#111827' }} />)
          : <SafeImage
          key={selected.url}
          src={selected.url}
          alt={imageAlt || `${alt} - изображение ${activeIndex + 1}`}
          width={600} 
          height={450}
          priority={activeIndex === 0}
          style={{ 
            borderRadius: 8,
            width: '100%',
            height: 'auto',
            aspectRatio: '4/3',
            background: '#f9fafb',
          }}
          imageStyle={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
        />}
        {items.length > 1 && !videoSelected && (
          <div 
            style={{
              position: 'absolute',
              top: 8,
              right: 8,
              background: 'rgba(0, 0, 0, 0.7)',
              color: 'white',
              padding: '4px 8px',
              borderRadius: 4,
              fontSize: '12px'
            }}
          >
            {activeIndex + 1} / {items.length}
          </div>
        )}
      </div>

      {imageAlt && <p className="gallery-caption" aria-hidden="true">{imageAlt}</p>}

      {/* Миниатюры */}
      {items.length > 1 && showThumbnails && (
        <div 
          className="gallery-thumbnails"
          style={{ 
            display: 'flex', 
            gap: 8, 
            marginTop: 12,
            overflowX: 'auto',
            paddingBottom: 4
          }}
        >
          {items.map((item, index) => {
            const isVideo = item.kind === 'video';
            const label = `${alt} - ${isVideo ? 'видео' : 'миниатюра'} ${index + 1}`;
            const caption = !isVideo && item.alt?.trim();
            return <button type="button"
              key={item.url}
              aria-pressed={activeIndex === index}
              aria-label={caption ? `${label}: ${caption}` : label}
              style={{
                flex: '0 0 auto',
                cursor: 'pointer',
                borderRadius: 4,
                overflow: 'hidden',
                border: activeIndex === index ? '2px solid #2563eb' : '2px solid transparent',
                opacity: activeIndex === index ? 1 : 0.7,
                transition: 'opacity 0.2s, border-color 0.2s',
                minWidth: '60px',
                padding: 0,
                color: isVideo ? '#fff' : undefined,
                background: isVideo ? '#111827' : 'transparent'
              }}
              onClick={() => setSelectedIndex(index)}
            >
              {isVideo ? <span aria-hidden="true">▶ Видео</span> : <SafeImage
                src={item.url}
                alt=""
                width={80} 
                height={60}
                style={{
                  width: '100%',
                  height: 'auto',
                  aspectRatio: '4/3'
                }}
              />}
            </button>;
          })}
        </div>
      )}

      {/* Модальное окно для зума */}
      {isZoomed && enableZoom && (
        <div 
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.95)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            cursor: 'pointer',
            padding: '40px 60px'
          }}
          onClick={() => setIsZoomed(false)}
        >
          <div style={{ 
            position: 'relative', 
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: '100%'
          }}>
            {/* Кнопка предыдущего изображения */}
            {items.length > 1 && (
              <button
                style={{
                  position: 'absolute',
                  left: -60,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'rgba(0, 0, 0, 0.8)',
                  color: 'white',
                  border: '2px solid rgba(255, 255, 255, 0.3)',
                  borderRadius: '50%',
                  width: 48,
                  height: 48,
                  cursor: 'pointer',
                  fontSize: '24px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'all 0.2s',
                  zIndex: 1001
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(0, 0, 0, 0.9)';
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.6)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(0, 0, 0, 0.8)';
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.3)';
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIndex(prev => prev > 0 ? prev - 1 : items.length - 1);
                }}
              >
                ‹
              </button>
            )}

            {/* Основное изображение */}
            {videoSelected ? <video key={selected.url} src={selected.url} aria-label={videoLabel}
              controls playsInline preload="metadata" onClick={event => event.stopPropagation()}
              style={{ maxWidth: '100%', maxHeight: '100%' }} /> : <img
              key={selected.url}
              src={selected.url}
              alt={imageAlt || `${alt} - увеличенное изображение`}
              style={{
                borderRadius: 8,
                maxWidth: 'calc(100vw - 120px)',
                maxHeight: 'calc(100vh - 80px)',
                width: 'auto',
                height: 'auto',
                objectFit: 'contain'
              }}
              onError={(e) => {
                const target = e.target as HTMLImageElement;
                target.style.display = 'none';
              }}
            />}

            {/* Кнопка следующего изображения */}
            {items.length > 1 && (
              <button
                style={{
                  position: 'absolute',
                  right: -60,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'rgba(0, 0, 0, 0.8)',
                  color: 'white',
                  border: '2px solid rgba(255, 255, 255, 0.3)',
                  borderRadius: '50%',
                  width: 48,
                  height: 48,
                  cursor: 'pointer',
                  fontSize: '24px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'all 0.2s',
                  zIndex: 1001
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(0, 0, 0, 0.9)';
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.6)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(0, 0, 0, 0.8)';
                  e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.3)';
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIndex(prev => prev < items.length - 1 ? prev + 1 : 0);
                }}
              >
                ›
              </button>
            )}

            {/* Кнопка закрытия */}
            <button
              style={{
                position: 'absolute',
                top: 16,
                right: 16,
                background: 'rgba(0, 0, 0, 0.8)',
                color: 'white',
                border: '2px solid rgba(255, 255, 255, 0.3)',
                borderRadius: '50%',
                width: 48,
                height: 48,
                cursor: 'pointer',
                fontSize: '24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.2s',
                zIndex: 1001
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(0, 0, 0, 0.9)';
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.6)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(0, 0, 0, 0.8)';
                e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.3)';
              }}
              onClick={(e) => {
                e.stopPropagation();
                setIsZoomed(false);
              }}
            >
              ×
            </button>

            {/* Счетчик изображений */}
            {items.length > 1 && (
              <div
                style={{
                  position: 'absolute',
                  bottom: 16,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  background: 'rgba(0, 0, 0, 0.7)',
                  color: 'white',
                  padding: '8px 16px',
                  borderRadius: 20,
                  fontSize: '14px'
                }}
              >
                {activeIndex + 1} / {items.length}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
