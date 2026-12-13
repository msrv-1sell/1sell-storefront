import Image from 'next/image';
import { useState } from 'react';

interface ImageProps {
  src?: string;
  alt: string;
  width?: number;
  height?: number;
  className?: string;
  style?: React.CSSProperties;
  imageStyle?: React.CSSProperties;
  priority?: boolean;
  placeholder?: 'blur' | 'empty';
  blurDataURL?: string;
}

export default function SafeImage({ 
  src, 
  alt, 
  width = 300, 
  height = 200, 
  className,
  style,
  imageStyle,
  priority = false,
  placeholder = 'empty',
  blurDataURL
}: ImageProps) {
  const [imageError, setImageError] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);

  // Если нет src или произошла ошибка загрузки, показываем плейсхолдер
  if (!src || imageError) {
    return (
      <div 
        className={className}
        style={{
          width: width,
          height: height,
          backgroundColor: '#f3f4f6',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#9ca3af',
          fontSize: '14px',
          ...style
        }}
      >
        {alt || 'Изображение'}
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', width, height, ...style }}>
      <Image
        src={src}
        alt={alt}
        width={width}
        height={height}
        unoptimized={src.startsWith('/media/')}
        className={className}
        preload={priority}
        placeholder={placeholder}
        blurDataURL={blurDataURL}
        onError={() => setImageError(true)}
        onLoad={() => setImageLoaded(true)}
        style={{
          objectFit: 'cover',
          borderRadius: '6px',
          ...imageStyle,
        }}
      />
      {!imageLoaded && !imageError && (
        <div 
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            backgroundColor: '#f3f4f6',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#9ca3af',
            fontSize: '12px',
            borderRadius: '6px',
          }}
        >
          Загрузка...
        </div>
      )}
    </div>
  );
}
